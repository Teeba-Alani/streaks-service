#!/bin/sh
# Creates every AWS resource streaks-service needs inside Floci (the local AWS emulator).
# Safe to run many times. Needs the AWS CLI and these variables (docker-compose sets them for you):
#   AWS_ENDPOINT_URL (http://localhost:4566 or http://floci:4566)  AWS_DEFAULT_REGION  AWS_ACCESS_KEY_ID  AWS_SECRET_ACCESS_KEY
#   INTERNAL_TOKEN   DATABASE_URL
# Optional: STREAKS_SERVICE_URL (where the Lambda calls the service), INFRA_DIR, LAMBDA_ZIP
set -eu

: "${AWS_ENDPOINT_URL:?set AWS_ENDPOINT_URL (http://localhost:4566 or http://floci:4566)}"
: "${INTERNAL_TOKEN:?set INTERNAL_TOKEN}"
: "${DATABASE_URL:?set DATABASE_URL (stored in Secrets Manager)}"

REGION="${AWS_DEFAULT_REGION:-us-east-1}"
PARAM="${SSM_INTERNAL_TOKEN_PARAM:-/habit-tracker/internal-token}"
DB_SECRET="${SECRET_DATABASE_URL_ID:-habit-tracker/streaks/database-url}"
LOG_GROUP="${CLOUDWATCH_LOG_GROUP:-/habit-tracker/streaks-service}"
BUCKET="${REPORT_BUCKET:-habit-tracker-streaks-reports}"
KEY_ALIAS="alias/habit-tracker"
INFRA="${INFRA_DIR:-/infra}"
LAMBDA_ZIP="${LAMBDA_ZIP:-/dist/finalize-challenges.zip}"
FN="streaks-finalize-challenges"
STREAKS_URL="${STREAKS_SERVICE_URL:-http://streaks-service:3002}"
LAMBDA_ENDPOINT="${LAMBDA_AWS_ENDPOINT_URL:-$AWS_ENDPOINT_URL}"

step() { echo "==> $*"; }

echo "Waiting for Floci at $AWS_ENDPOINT_URL ..."
i=0
until aws ssm describe-parameters >/dev/null 2>&1; do
  i=$((i + 1))
  if [ "$i" -gt 60 ]; then echo "Floci did not answer after 60 s"; exit 1; fi
  sleep 1
done
ACCOUNT="$(aws sts get-caller-identity --query Account --output text)"

# ---- 1. KMS: one encryption key for the project's secrets
step "KMS key $KEY_ALIAS"
if ! aws kms describe-key --key-id "$KEY_ALIAS" >/dev/null 2>&1; then
  KEY_ID="$(aws kms create-key --description "habit-tracker secrets" --query KeyMetadata.KeyId --output text)"
  aws kms create-alias --alias-name "$KEY_ALIAS" --target-key-id "$KEY_ID"
fi
# NEW: always look up the key ARN (just created or already existing)
KEY_ARN="$(aws kms describe-key --key-id "$KEY_ALIAS" --query KeyMetadata.Arn --output text)"

# ---- 2. SSM: the shared token, encrypted with that key (contract 3.3)
step "SSM parameter $PARAM (SecureString, encrypted with $KEY_ALIAS)"
aws ssm put-parameter --name "$PARAM" --type SecureString --key-id "$KEY_ALIAS" --value "$INTERNAL_TOKEN" --overwrite >/dev/null

# ---- 3. Secrets Manager: the database connection string
step "Secrets Manager secret $DB_SECRET"
if aws secretsmanager describe-secret --secret-id "$DB_SECRET" >/dev/null 2>&1; then
  aws secretsmanager put-secret-value --secret-id "$DB_SECRET" --secret-string "$DATABASE_URL" >/dev/null
else
  aws secretsmanager create-secret --name "$DB_SECRET" --kms-key-id "$KEY_ALIAS" --secret-string "$DATABASE_URL" >/dev/null
fi

# ---- 4. CloudWatch Logs: where the service sends its request logs
step "CloudWatch log group $LOG_GROUP"
aws logs create-log-group --log-group-name "$LOG_GROUP" >/dev/null 2>&1 || true

# ---- 5. S3: bucket for the daily stats reports written by the Lambda
step "S3 bucket $BUCKET"
aws s3api create-bucket --bucket "$BUCKET" >/dev/null 2>&1 || true

# ---- 6. IAM: least-privilege roles (templates in infra/iam, placeholders filled in here)
# CHANGED: also replaces __KEY_ARN__
render() { sed -e "s|__ACCOUNT_ID__|$ACCOUNT|g" -e "s|__REGION__|$REGION|g" -e "s|__BUCKET__|$BUCKET|g" -e "s|__KEY_ARN__|$KEY_ARN|g" "$1"; }
make_role() {   # $1 role name, $2 policy template, $3 trust policy
  render "$INFRA/iam/$2" > "/tmp/$1-policy.json"
  cp "$INFRA/iam/$3" "/tmp/$1-trust.json"
  aws iam get-role --role-name "$1" >/dev/null 2>&1 \
    || aws iam create-role --role-name "$1" --assume-role-policy-document "file:///tmp/$1-trust.json" >/dev/null
  POLICY_ARN="arn:aws:iam::$ACCOUNT:policy/$1-policy"
  # CHANGED: an existing policy gets the new document as its default version
  if aws iam get-policy --policy-arn "$POLICY_ARN" >/dev/null 2>&1; then
    # IAM allows at most 5 versions: free a slot by deleting the oldest non-default one
    VERSION_COUNT="$(aws iam list-policy-versions --policy-arn "$POLICY_ARN" \
      --query 'length(Versions)' --output text)"
    if [ "$VERSION_COUNT" -ge 5 ]; then
      OLDEST="$(aws iam list-policy-versions --policy-arn "$POLICY_ARN" \
        --query 'sort_by(Versions[?IsDefaultVersion==`false`], &CreateDate)[0].VersionId' --output text)"
      aws iam delete-policy-version --policy-arn "$POLICY_ARN" --version-id "$OLDEST"
    fi
    aws iam create-policy-version --policy-arn "$POLICY_ARN" \
      --policy-document "file:///tmp/$1-policy.json" --set-as-default >/dev/null
  else
    aws iam create-policy --policy-name "$1-policy" --policy-document "file:///tmp/$1-policy.json" >/dev/null
  fi
  aws iam attach-role-policy --role-name "$1" --policy-arn "$POLICY_ARN"
}
step "IAM roles streaks-service-role and streaks-lambda-role"
make_role streaks-service-role service-policy.json trust-service.json
make_role streaks-lambda-role lambda-policy.json trust-lambda.json

# ---- 7. Lambda + daily schedule (needs: npm run build:lambda)
if [ -f "$LAMBDA_ZIP" ]; then
  step "Lambda function $FN"
  ENV_JSON="{\"Variables\":{\"STREAKS_SERVICE_URL\":\"$STREAKS_URL\",\"SSM_INTERNAL_TOKEN_PARAM\":\"$PARAM\",\"REPORT_BUCKET\":\"$BUCKET\",\"LAMBDA_AWS_ENDPOINT_URL\":\"$LAMBDA_ENDPOINT\"}}"
  if aws lambda get-function --function-name "$FN" >/dev/null 2>&1; then
    aws lambda update-function-code --function-name "$FN" --zip-file "fileb://$LAMBDA_ZIP" >/dev/null
    aws lambda update-function-configuration --function-name "$FN" --environment "$ENV_JSON" >/dev/null
  else
    aws lambda create-function --function-name "$FN" --runtime nodejs20.x --handler index.handler \
      --role "arn:aws:iam::$ACCOUNT:role/streaks-lambda-role" --timeout 60 \
      --zip-file "fileb://$LAMBDA_ZIP" --environment "$ENV_JSON" >/dev/null
  fi
  step "EventBridge rule: run it once a day"
  aws events put-rule --name streaks-daily-finalize --schedule-expression "rate(1 day)" >/dev/null
  FN_ARN="$(aws lambda get-function --function-name "$FN" --query Configuration.FunctionArn --output text)"
  aws lambda add-permission --function-name "$FN" --statement-id events-daily --action lambda:InvokeFunction \
    --principal events.amazonaws.com >/dev/null 2>&1 || true
  aws events put-targets --rule streaks-daily-finalize --targets "Id=1,Arn=$FN_ARN" >/dev/null
else
  echo "(skipped Lambda: $LAMBDA_ZIP not found. Run 'npm run build:lambda' first, then run this script again.)"
fi

# NEW: guard. Rendered policies must name the key ARN and contain no wildcard key or leftover placeholder.
step "Checking rendered IAM policies"
for f in /tmp/*-policy.json; do
  [ -f "$f" ] || continue
  if grep -q 'key/\*' "$f" || grep -q '__' "$f"; then
    echo "ERROR: $f still contains 'key/*' or an unreplaced __PLACEHOLDER__" >&2
    exit 1
  fi
done
echo "Policy check passed."

echo "Floci is ready: KMS, SSM, Secrets Manager, CloudWatch Logs, S3, IAM$( [ -f "$LAMBDA_ZIP" ] && echo ', Lambda + schedule')."
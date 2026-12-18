#!/usr/bin/env bash
# Writes a short-lived AWS console sign-in URL (federation, ~15 min) to tmp/console_login.txt,
# so the recorder can film the Step Functions and DynamoDB consoles.
# usage: AWS_PROFILE=<profile> ./console_login.sh
set -euo pipefail
cd "$(dirname "$0")"
mkdir -p tmp
aws configure export-credentials --format process > tmp/creds.json
python - <<'PY'
import json, urllib.parse, urllib.request
c = json.load(open("tmp/creds.json"))
sess = json.dumps({"sessionId": c["AccessKeyId"], "sessionKey": c["SecretAccessKey"], "sessionToken": c["SessionToken"]})
url = "https://signin.aws.amazon.com/federation?Action=getSigninToken&Session=" + urllib.parse.quote(sess)
tok = json.loads(urllib.request.urlopen(url, timeout=30).read())["SigninToken"]
open("tmp/console_login.txt", "w").write(
    "https://signin.aws.amazon.com/federation?Action=login&Issuer=baithak-demo&Destination=x&SigninToken=" + tok)
PY
rm -f tmp/creds.json
echo "wrote tmp/console_login.txt"

"""What one 400-guest wedding costs to run on AWS, before any free tier.

Usage per action is measured on the live stack (CloudWatch metrics and Step Functions
history, 17-19 Dec 2026: 169 seating runs, 478 CP-SAT runs, 319 Nova calls, 3,768 API calls).
Prices are on-demand list prices for ap-southeast-2 (Sydney) from the AWS Price List API.
The wedding itself (how many seatings, questions, phones) is an assumption, written out below.

  python scripts/cost_per_wedding.py
"""
from __future__ import annotations

USD_INR = 93.0  # early Dec 2026

# ---- prices (USD, Sydney, on-demand) ------------------------------------------------
LAMBDA_GBS = 0.0000166667          # per GB-second, x86
LAMBDA_REQ = 0.20 / 1e6
SFN_TRANSITION = 0.000025          # Standard workflows
HTTP_API_REQ = 1.29 / 1e6
NOVA_IN = 0.00032 / 1000           # Nova 2 Lite, global cross-Region inference, per token
NOVA_OUT = 0.00263 / 1000
POLLY_CHAR = 30 / 1e6              # generative voice (neural is $16/M): the dearer one, to be safe
SCHEDULER_INVOKE = 1.20 / 1e6
SNS_EMAIL = 2.00 / 1e5
AMPLIFY_GB = 0.15                  # data served

# ---- measured on the live stack ----------------------------------------------------------
RUNS = 169                                     # Step Functions executions
SOLVER_GBS_PER_RUN = 6_366_345.7 / 1000 * 3008 / 1024 / RUNS   # 3 CP-SAT Lambdas race (3 GB each)
PIPELINE_GBS_PER_RUN = 189_355.6 / 1000 * 1024 / 1024 / RUNS   # check, score, summary, publish steps
LAMBDA_CALLS_PER_RUN = (478 + 503) / RUNS
TRANSITIONS_PER_RUN = 12
NOVA_IN_PER_CALL = 840_289 / 319                # tokens
NOVA_OUT_PER_CALL = 51_363 / 319
API_GBS_PER_CALL = 0.18333 * 1769 / 1024        # 183 ms at 1,769 MB
DDB_PER_API_CALL = 0.038140 / 3768              # DynamoDB bill / API calls over the same days
AGENT_GBS_PER_QUESTION = 3.192 * 1536 / 1024    # Strands agent Lambda, 3.2 s at 1.5 GB
WATCH_GBS_PER_CHECK = 3.0 * 1024 / 1024         # hourly forecast check (assumed 3 s; no scheduled run yet)
PAGE_BYTES = 125_037 + 18_512 + 820             # the app, gzipped (JS + CSS + HTML)

# ---- one wedding (assumptions) ---------------------------------------------------------
W = {
    "seatings": 13,          # first seating + repairs as RSVPs change + one on the night
    "nova_calls": 120,       # rules typed, WhatsApp messages read, summaries, 1 sketch, ~3 per agent question
    "agent_questions": 20,
    "host_api_calls": 3000,  # the planner using the app for a few weeks
    "watch_checks": 9,       # hourly, 6 pm to 2 am
    "guest_api_calls": 400 * 3 + 20 * 60,      # every guest finds a seat; 20 escort requests poll for ~5 min
    "volunteer_api_calls": 6 * 4 * 3600 // 5,  # 6 volunteer phones refresh every 5 s for 4 hours
    "control_room_api_calls": 8 * 3600 // 10 + 8 * 3600 // 8,
    "readouts": 100,         # "read it out" taps, ~120 characters each
    "readout_chars": 120,
    "emails": 3,
    "page_loads": 400 + 6 + 3 + 1,
}


def cost() -> dict[str, float]:
    api_calls = W["host_api_calls"] + W["guest_api_calls"] + W["volunteer_api_calls"] + W["control_room_api_calls"]
    per_api = HTTP_API_REQ + LAMBDA_REQ + API_GBS_PER_CALL * LAMBDA_GBS + DDB_PER_API_CALL
    per_run = (TRANSITIONS_PER_RUN * SFN_TRANSITION + (SOLVER_GBS_PER_RUN + PIPELINE_GBS_PER_RUN) * LAMBDA_GBS
               + LAMBDA_CALLS_PER_RUN * LAMBDA_REQ)
    per_nova = NOVA_IN_PER_CALL * NOVA_IN + NOVA_OUT_PER_CALL * NOVA_OUT
    return {
        "Seating runs (Step Functions + CP-SAT on Lambda)": W["seatings"] * per_run,
        "Amazon Nova calls (Bedrock)": W["nova_calls"] * per_nova,
        "Ask Baithak agent (Lambda)": W["agent_questions"] * (AGENT_GBS_PER_QUESTION * LAMBDA_GBS + LAMBDA_REQ),
        f"API calls: {api_calls:,} (API Gateway + Lambda + DynamoDB)": api_calls * per_api,
        "Night Watch (EventBridge Scheduler + Lambda + SNS)": W["watch_checks"] * (
            SCHEDULER_INVOKE + WATCH_GBS_PER_CHECK * LAMBDA_GBS + LAMBDA_REQ) + W["emails"] * SNS_EMAIL,
        "Read-outs (Amazon Polly)": W["readouts"] * W["readout_chars"] * POLLY_CHAR,
        "App downloads (Amplify)": W["page_loads"] * PAGE_BYTES / 1024 ** 3 * AMPLIFY_GB,
    }, {"per_run": per_run, "per_nova": per_nova, "per_api": per_api}


if __name__ == "__main__":
    parts, unit = cost()
    total = sum(parts.values())
    for k, v in sorted(parts.items(), key=lambda kv: -kv[1]):
        print(f"{k:<62} ${v:8.4f}   Rs {v * USD_INR:6.2f}")
    print(f"{'Total for one 400-guest wedding':<62} ${total:8.4f}   Rs {total * USD_INR:6.2f}")
    print("one seating run", f"${unit['per_run']:.5f}", "| one Nova call", f"${unit['per_nova']:.5f}",
          "| one API call", f"${unit['per_api']:.7f}")

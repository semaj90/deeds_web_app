"""Long-lived prompt renderer for the task context packet writer. No model call, no writes.

One JSON request per stdin line, one JSON reply per stdout line, in order. It renders with the same
function as `parent_atlas_dspy_repair.py --render-once`, without paying the import for every request.
"""
import json
import sys

from parent_atlas_dspy_repair import render_recommend_messages_v1


def main() -> None:
    replies = sys.stdout
    sys.stdout = sys.stderr  # library prints must not corrupt the reply stream
    for line in sys.stdin.buffer:
        try:
            reply = {"messages": render_recommend_messages_v1(json.loads(line.decode("utf-8")))}
        except Exception as error:  # one bad request must not end the batch
            reply = {"error": f"{type(error).__name__}: {error}"[:300]}
        replies.write(json.dumps(reply) + "\n")
        replies.flush()


if __name__ == "__main__":
    main()

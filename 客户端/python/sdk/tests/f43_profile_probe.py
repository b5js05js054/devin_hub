"""Consume the same real dsh profile and expected values as the TS SDK."""
from __future__ import annotations

import json
import os
from pathlib import Path
from deepseek_harness import DeepSeekHarness


def main() -> None:
    expected = json.loads(Path(os.environ['F43_EXPECTED']).read_text(encoding='utf-8'))
    def answer(request, cancelled):
        assert request.questions[0]['id'] == 'format'
        assert not cancelled.is_set()
        return {'answers': [{'id': 'format', 'selected': ['CSV']}]}
    with DeepSeekHarness(profile='f43', provider='mock', model='mock', on_user_question=answer,
                         initialize_timeout_seconds=30, request_timeout_seconds=10,
                         _launch_args=tuple(json.loads(os.environ['F43_LAUNCH']))) as harness:
        values = []
        for text in ['hello', '/compact', '/plan choose']:
            result = harness.run(text, session_id='python-profile')
            values.append({'input': text, 'text': result.final_response, 'reason': result.finish_reason})
        assert values == expected
        harness.resume_session('typescript-profile', {'permission_mode': 'danger-full-access'})
    print(json.dumps(values))


if __name__ == '__main__':
    main()

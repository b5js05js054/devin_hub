from __future__ import annotations

import json
import shutil
from pathlib import Path

from deepseek_harness import DeepSeekHarness


def test_run_native_command_and_prompt_share_root_and_tree_expectations() -> None:
    root = Path(__file__).resolve().parents[3]
    tests = root / 'packages' / 'sdk' / 'client' / 'tests'
    expected = json.loads((tests / 'expected' / 'f43-run.json').read_text(encoding='utf-8'))
    node = shutil.which('node')
    assert node is not None, 'Node is required to run the shared SDK protocol fixture'
    with DeepSeekHarness(_launch_args=(node, str(tests / 'fixtures' / 'f43-peer.mjs')), request_timeout_seconds=5) as harness:
        for item in expected:
            seen = []
            result = harness.run(item['input'], session_id='main', on_notification=lambda n: seen.append(n.method))
            assert (result.session_id, result.final_response, result.finish_reason) == ('main', item['finalResponse'], item['finishReason'])
            assert [event['type'] for event in result.events] == item['eventTypes']
            assert sorted({n.payload['sessionId'] for n in result.notifications if 'sessionId' in n.payload}) == item['treeSessionIds']
            assert seen == [n.method for n in result.notifications]

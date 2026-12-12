from __future__ import annotations

import json
import shutil
from pathlib import Path
from pydantic import BaseModel
from deepseek_harness import DeepSeekHarness, HarnessClient, HarnessConfig
import logging
import pytest


class Result(BaseModel):
    answer: dict | None = None
    error: dict | None = None


def test_native_question_callback_services_waiting_outbound_request() -> None:
    root = Path(__file__).resolve().parents[3]
    node = shutil.which('node')
    seen = []
    def answer(request, cancelled):
        seen.append(request.session_id)
        assert not cancelled.is_set()
        return {'answers': [{'id': 'format', 'selected': ['CSV']}]}
    with HarnessClient(HarnessConfig(request_timeout_seconds=5, on_user_question=answer),
                       _launch_args=(node, str(root / 'packages/sdk/client/tests/fixtures/f43-questions.mjs'))) as client:
        init = client.initialize(cwd=str(root), provider='mock', model='mock')
        assert json.loads(init.serverInfo.version) == {'userQuestions': True}
        result = client.request('test/question', {}, response_model=Result)
        assert result.answer == {'answers': [{'id': 'format', 'selected': ['CSV']}]}
        assert result.error is None
        assert seen == ['main']


def test_resume_permissions_are_forwarded_on_wire() -> None:
    root = Path(__file__).resolve().parents[3]
    node = shutil.which('node')
    with DeepSeekHarness(_launch_args=(node, str(root / 'packages/sdk/client/tests/fixtures/f43-questions.mjs')),
                         request_timeout_seconds=5) as harness:
        assert harness.resume_session('saved', {'permission_mode': 'workspace-write'}).id == 'saved'
        result = harness.client._request_raw('test/resume')
        assert result == {'sessionId': 'saved', 'permissionMode': 'workspace-write'}


def test_stderr_is_logged_before_initialization_settles(caplog) -> None:
    root = Path(__file__).resolve().parents[3]
    node = shutil.which('node')
    caplog.set_level(logging.INFO, logger='deepseek_harness.runtime')
    with HarnessClient(HarnessConfig(env={'F43_HANG_INITIALIZE': '1'}, initialize_timeout_seconds=0.5),
                       _launch_args=(node, str(root / 'packages/sdk/client/tests/fixtures/f43-questions.mjs'))) as client:
        client._request_raw('test/ready')
        with pytest.raises(TimeoutError):
            client.initialize(cwd=str(root), provider='mock', model='mock')
    assert 'initializing runtime' in caplog.text


def test_runtime_cancellation_releases_callback_without_accepting_late_approval() -> None:
    import threading
    from concurrent.futures import ThreadPoolExecutor

    root = Path(__file__).resolve().parents[3]
    node = shutil.which('node')
    entered, released = threading.Event(), threading.Event()

    def answer(request, cancelled):
        entered.set()
        assert cancelled.wait(5), 'runtime did not cancel the host callback'
        released.set()
        return {'answers': [{'id': 'format', 'selected': ['approve']}]}

    with HarnessClient(HarnessConfig(on_user_question=answer, request_timeout_seconds=5),
                       _launch_args=(node, str(root / 'packages/sdk/client/tests/fixtures/f43-questions.mjs'))) as client:
        client.initialize(cwd=str(root), provider='mock', model='mock')
        with ThreadPoolExecutor(max_workers=1) as workers:
            pending = workers.submit(client._request_raw, 'test/question', {'requestId': 'cancel-me'}, timeout_seconds=1)
            assert entered.wait(5)
            client._request_raw('test/cancel', {'requestId': 'cancel-me', 'sessionId': 'main'})
            assert released.wait(5)
            with pytest.raises(TimeoutError):
                pending.result(timeout=5)


def test_callback_failure_and_dismissal_remain_non_approval_wire_results() -> None:
    root = Path(__file__).resolve().parents[3]
    node = shutil.which('node')
    count = 0

    def answer(request, cancelled):
        nonlocal count
        count += 1
        if count == 1:
            raise RuntimeError('host UI unavailable')
        return {'cancelled': True}

    with HarnessClient(HarnessConfig(on_user_question=answer, request_timeout_seconds=5),
                       _launch_args=(node, str(root / 'packages/sdk/client/tests/fixtures/f43-questions.mjs'))) as client:
        client.initialize(cwd=str(root), provider='mock', model='mock')
        failed = client.request('test/question', {}, response_model=Result)
        assert failed.answer is None
        assert failed.error['code'] == -32603
        assert failed.error['message'] == 'host UI unavailable'
        dismissed = client.request('test/question', {}, response_model=Result)
        assert dismissed.answer == {'cancelled': True}
        assert dismissed.error is None

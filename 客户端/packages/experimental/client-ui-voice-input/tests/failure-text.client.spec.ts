/** Stable speech failure codes select localized guidance rather than raw service diagnostics. */
import { expect, it } from 'vitest'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { failureText } from '../src/client/failure-text.ts'
import { zh } from '../src/client/locales.ts'

it('localizes cloud quota failures without displaying the provider diagnostic', () => {
  const failure = Object.assign(new Error('HTTP 402 private diagnostic'), { isDSHRemoteError: true,
    code: 'speech/transcription-failed', details: { code: 'quota-exceeded', reason: 'balance' } })
  expect(failureText(failure, makeTranslate(zh))).toBe('DeepSeek 余额或额度不足，请检查账号或改用本地识别。')
})

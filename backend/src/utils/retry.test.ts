import { withRetry } from './retry';

const failure = (over: object) => Object.assign(new Error('x'), over);

it.each([{ code: 'EAI_AGAIN' }, { original: { code: 'ENOTFOUND' } }])('tries again when nothing was sent: %j', async (over) => {
  const call = jest.fn().mockRejectedValueOnce(failure(over)).mockResolvedValue('ok');
  await expect(withRetry(call, [0, 0])).resolves.toBe('ok');
  expect(call).toHaveBeenCalledTimes(2);
});

it.each([{ code: 'ECONNABORTED' }, { code: 'ETIMEDOUT' }, { response: { status: 500 } }])(
  'does not repeat a request that may have arrived: %j',
  async (over) => {
    const call = jest.fn().mockRejectedValue(failure(over));
    await expect(withRetry(call, [0, 0])).rejects.toThrow('x');
    expect(call).toHaveBeenCalledTimes(1);
  }
);

it('gives up in the end', async () => {
  const call = jest.fn().mockRejectedValue(failure({ code: 'EAI_AGAIN' }));
  await expect(withRetry(call, [0, 0])).rejects.toThrow('x');
  expect(call).toHaveBeenCalledTimes(3);
});

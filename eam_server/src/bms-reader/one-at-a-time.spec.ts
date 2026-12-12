import { oneAtATime } from './one-at-a-time';

const deferred = () => {
  let resolve!: () => void;
  let reject!: (e: Error) => void;
  const promise = new Promise<void>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
};
const flush = () => new Promise((r) => setImmediate(r));

describe('oneAtATime', () => {
  it('starts a task only after the one before it has settled, in call order', async () => {
    const run = oneAtATime();
    const started: string[] = [];
    const a = deferred();
    const b = deferred();
    const first = run(async () => {
      started.push('a');
      await a.promise;
      return 1;
    });
    const second = run(async () => {
      started.push('b');
      await b.promise;
      return 2;
    });
    await flush();
    expect(started).toEqual(['a']);
    a.resolve();
    await expect(first).resolves.toBe(1);
    await flush();
    expect(started).toEqual(['a', 'b']);
    b.resolve();
    await expect(second).resolves.toBe(2);
  });

  it('passes a failure to its caller and still runs the next task', async () => {
    const run = oneAtATime();
    const failing = run(() => Promise.reject(new Error('no BMS found')));
    const next = run(() => Promise.resolve('connected'));
    await expect(failing).rejects.toThrow('no BMS found');
    await expect(next).resolves.toBe('connected');
  });

  it('keeps separate queues for separate instances', async () => {
    const one = oneAtATime();
    const other = oneAtATime();
    const hold = deferred();
    void one(() => hold.promise);
    await expect(other(() => Promise.resolve('free'))).resolves.toBe('free');
    hold.resolve();
  });
});

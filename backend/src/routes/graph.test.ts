jest.mock('../services/graphService');
import { affectedBy } from './graph.routes';

const depends = (...pairs: string[]) =>
  pairs.map((p) => ({ serviceId: p.split('>')[0], dependsOn: p.split('>')[1] }));

it('follows dependencies all the way, but not to unrelated services', () => {
  const all = depends('web>api', 'mobile>api', 'api>db', 'jobs>queue');
  expect(affectedBy('db', all)).toEqual(['api', 'web', 'mobile']);
  expect(affectedBy('web', all)).toEqual([]);
});

it('ends on cycles and never lists the service itself', () => {
  expect(affectedBy('a', depends('a>b', 'b>c', 'c>a')).sort()).toEqual(['b', 'c']);
});

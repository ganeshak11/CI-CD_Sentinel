jest.mock('axios', () => ({ __esModule: true, default: { get: jest.fn() } }));
import axios from 'axios';
import { listRepositories } from './github.service';

const repos = (n: number, over = {}) =>
  Array.from({ length: n }, (_, i) => ({ full_name: `acme/r${i}`, description: null, private: true, archived: false, ...over }));

it('reads every page of repositories and leaves out archived ones', async () => {
  const get = axios.get as jest.Mock;
  get.mockResolvedValueOnce({ data: repos(100) }).mockResolvedValueOnce({ data: [...repos(1), ...repos(2, { archived: true })] });
  const found = await listRepositories();
  expect(get).toHaveBeenCalledTimes(2);
  expect(found).toHaveLength(101);
  expect(found[0]).toEqual({ fullName: 'acme/r0', description: null, private: true });
});

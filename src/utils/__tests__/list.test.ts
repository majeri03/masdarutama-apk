/**
 * Unit test — src/utils/list.ts (ronde 3, F-21).
 *
 * mergeUniqueById: halaman yang termuat dua kali tidak boleh
 * menggandakan baris di daftar.
 */
import { mergeUniqueById } from '../list';

describe('mergeUniqueById', () => {
  it('menggabung tanpa duplikat id', () => {
    const prev = [{ id: 'a' }, { id: 'b' }];
    const fresh = [{ id: 'b' }, { id: 'c' }];
    expect(mergeUniqueById(prev, fresh)).toEqual([{ id: 'a' }, { id: 'b' }, { id: 'c' }]);
  });

  it('halaman yang sama persis termuat dua kali -> tidak ada baris ganda', () => {
    const prev = [{ id: 'a' }, { id: 'b' }];
    expect(mergeUniqueById(prev, [{ id: 'a' }, { id: 'b' }])).toEqual(prev);
  });

  it('daftar baru kosong -> daftar lama utuh (referensi sama)', () => {
    const prev = [{ id: 'a' }];
    expect(mergeUniqueById(prev, [])).toBe(prev);
  });

  it('daftar lama kosong -> salinan daftar baru', () => {
    expect(mergeUniqueById([], [{ id: 'a' }])).toEqual([{ id: 'a' }]);
  });

  it('item tanpa id tetap ditambahkan', () => {
    const prev = [{ id: 'a' }];
    const merged = mergeUniqueById(prev, [{}, { id: 'b' }]);
    expect(merged).toHaveLength(3);
  });
});

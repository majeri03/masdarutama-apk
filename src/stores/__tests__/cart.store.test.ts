/**
 * Unit test — src/stores/cart.store.ts (POS cart, APK-LOG-02 round 1).
 *
 * Mencakup: tambah/hapus item, qty, clamp diskon (QA M-30), ganti satuan,
 * diskon global, total, hold/resume, clear, dan persist ke AsyncStorage
 * (rehidrasi sesudah "restart" app).
 *
 * AsyncStorage di-mock dengan mock resmi paket; tiap test mendapat
 * instance store baru lewat jest.resetModules + dynamic import supaya
 * state tidak bocor antar test.
 */
jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);

import AsyncStorage from '@react-native-async-storage/async-storage';
import type { Product } from '../../types';

const CART_STORAGE_KEY = 'cart-store-storage-v1';

function makeProduct(overrides: Partial<Product> = {}): Product {
  return {
    id: 'prod-1',
    code: 'SMN-001',
    barcode: null,
    name: 'Semen Tonasa 50kg',
    description: null,
    categoryId: 'cat-1',
    subCategoryId: null,
    supplierId: null,
    minStock: 0,
    currentStock: 100,
    isActive: true,
    createdAt: '2026-01-01',
    updatedAt: '2026-01-01',
    productUnits: [
      {
        id: 'pu-sak',
        productId: 'prod-1',
        unitId: 'unit-sak',
        conversionValue: 50,
        buyPrice: 70000,
        sellPrice: 85000,
        isPrimary: true,
        unit: { id: 'unit-sak', name: 'Sak', symbol: null, description: null, createdAt: '', updatedAt: '' },
      },
      {
        id: 'pu-kg',
        productId: 'prod-1',
        unitId: 'unit-kg',
        conversionValue: 1,
        buyPrice: 1400,
        sellPrice: 1700,
        isPrimary: false,
        unit: { id: 'unit-kg', name: 'Kg', symbol: null, description: null, createdAt: '', updatedAt: '' },
      },
    ],
    productImages: [],
    ...overrides,
  };
}

import { useCartStore } from '../cart.store';

// Store adalah singleton per modul — tiap test mereset state-nya secara
// eksplisit (lihat resetStore di bawah), BUKAN lewat jest.resetModules().
// Alasan: resetModules juga me-reset modul mock AsyncStorage, sehingga
// instance mock yang dipakai store berbeda dengan yang dibaca test
// (persist jadi "hilang"). Singleton + reset eksplisit menghindari itu
// dan tetap hermetic.
async function freshStore() {
  return useCartStore;
}

async function resetStore() {
  await AsyncStorage.clear();
  useCartStore.setState({
    items: [],
    selectedCustomerId: null,
    discount: 0,
    notes: '',
    tax: 0,
    heldCarts: [],
  });
  // Persist menulis async — beri waktu tulis state kosong selesai supaya
  // tidak bocor ke test berikutnya.
  await new Promise((r) => setTimeout(r, 0));
}

describe('cart store — item', () => {
  beforeEach(async () => {
    await resetStore();
  });

  it('addItem menambah item qty 1 dengan subtotal = harga satuan', async () => {
    const store = await freshStore();
    store.getState().addItem(makeProduct(), 'unit-sak');
    const { items } = store.getState();
    expect(items).toHaveLength(1);
    expect(items[0].quantity).toBe(1);
    expect(items[0].unitPrice).toBe(85000);
    expect(items[0].subtotal).toBe(85000);
    expect(items[0].unitName).toBe('Sak');
  });

  it('addItem produk+satuan yang sama menaikkan qty, bukan duplikat baris', async () => {
    const store = await freshStore();
    const p = makeProduct();
    store.getState().addItem(p, 'unit-sak');
    store.getState().addItem(p, 'unit-sak');
    const { items } = store.getState();
    expect(items).toHaveLength(1);
    expect(items[0].quantity).toBe(2);
    expect(items[0].subtotal).toBe(170000);
  });

  it('addItem satuan berbeda jadi baris terpisah', async () => {
    const store = await freshStore();
    const p = makeProduct();
    store.getState().addItem(p, 'unit-sak');
    store.getState().addItem(p, 'unit-kg');
    expect(store.getState().items).toHaveLength(2);
  });

  it('addItem dengan unitId tak dikenal tidak menambah apa-apa', async () => {
    const store = await freshStore();
    store.getState().addItem(makeProduct(), 'unit-tidak-ada');
    expect(store.getState().items).toHaveLength(0);
  });

  it('removeItem hanya menghapus baris yang dituju', async () => {
    const store = await freshStore();
    const p = makeProduct();
    store.getState().addItem(p, 'unit-sak');
    store.getState().addItem(p, 'unit-kg');
    const [first] = store.getState().items;
    store.getState().removeItem(first.id);
    const { items } = store.getState();
    expect(items).toHaveLength(1);
    expect(items[0].unitName).toBe('Kg');
  });

  it('updateQuantity < 1 diabaikan', async () => {
    const store = await freshStore();
    store.getState().addItem(makeProduct(), 'unit-sak');
    const { id } = store.getState().items[0];
    store.getState().updateQuantity(id, 0);
    expect(store.getState().items[0].quantity).toBe(1);
  });

  it('updateQuantity NaN/pecahan diabaikan (M-18 — server hanya terima qty bulat)', async () => {
    const store = await freshStore();
    store.getState().addItem(makeProduct(), 'unit-sak');
    const { id } = store.getState().items[0];
    store.getState().updateQuantity(id, NaN);
    expect(store.getState().items[0].quantity).toBe(1);
    store.getState().updateQuantity(id, 1.5);
    expect(store.getState().items[0].quantity).toBe(1);
    store.getState().updateQuantity(id, 3);
    expect(store.getState().items[0].quantity).toBe(3);
  });

  it('updateItemPrice sinkron ke harga master + batasi diskon (M-05)', async () => {
    const store = await freshStore();
    store.getState().addItem(makeProduct(), 'unit-sak');
    const { id } = store.getState().items[0];
    store.getState().updateItemDiscount(id, 80000);
    store.getState().updateItemPrice(id, 90000);
    const item = store.getState().items[0];
    expect(item.unitPrice).toBe(90000);
    expect(item.subtotal).toBe(10000);
    // Harga turun di bawah diskon -> diskon dipangkas, subtotal tidak negatif.
    store.getState().updateItemPrice(id, 50000);
    const item2 = store.getState().items[0];
    expect(item2.discount).toBe(50000);
    expect(item2.subtotal).toBe(0);
    // Harga tidak valid ditolak.
    store.getState().updateItemPrice(id, NaN);
    expect(store.getState().items[0].unitPrice).toBe(50000);
    store.getState().updateItemPrice(id, -100);
    expect(store.getState().items[0].unitPrice).toBe(50000);
  });
});

describe('cart store — diskon & total (QA M-30)', () => {
  beforeEach(async () => {
    await resetStore();
  });

  it('diskon per-item dibatasi 0..(qty x harga)', async () => {
    const store = await freshStore();
    store.getState().addItem(makeProduct(), 'unit-sak');
    const { id } = store.getState().items[0];
    store.getState().updateItemDiscount(id, 200000);
    expect(store.getState().items[0].discount).toBe(85000);
    expect(store.getState().items[0].subtotal).toBe(0);
    store.getState().updateItemDiscount(id, -5000);
    expect(store.getState().items[0].discount).toBe(0);
  });

  it('ganti satuan ke yang lebih murah ikut membatasi diskon', async () => {
    const store = await freshStore();
    store.getState().addItem(makeProduct(), 'unit-sak');
    const { id } = store.getState().items[0];
    store.getState().updateItemDiscount(id, 80000);
    store.getState().updateItemUnit(id, 'unit-kg');
    const item = store.getState().items[0];
    expect(item.unitPrice).toBe(1700);
    expect(item.discount).toBe(1700);
    expect(item.subtotal).toBe(0);
  });

  it('diskon global dibatasi 0..(gross - diskon item)', async () => {
    const store = await freshStore();
    store.getState().addItem(makeProduct(), 'unit-sak');
    store.getState().setDiscount(999999);
    expect(store.getState().discount).toBe(85000);
    store.getState().setDiscount(-100);
    expect(store.getState().discount).toBe(0);
  });

  it('getCalculation menghitung subtotal, diskon, dan grandTotal', async () => {
    const store = await freshStore();
    const p = makeProduct();
    store.getState().addItem(p, 'unit-sak');
    store.getState().addItem(p, 'unit-sak');
    const { id } = store.getState().items[0];
    store.getState().updateItemDiscount(id, 10000);
    store.getState().setDiscount(5000);
    const calc = store.getState().getCalculation();
    expect(calc.subtotal).toBe(170000);
    expect(calc.itemDiscount).toBe(10000);
    expect(calc.totalDiscount).toBe(15000);
    expect(calc.grandTotal).toBe(155000);
  });

  it('grandTotal tidak pernah negatif', async () => {
    const store = await freshStore();
    store.getState().addItem(makeProduct(), 'unit-sak');
    store.getState().setDiscount(85000);
    expect(store.getState().getCalculation().grandTotal).toBe(0);
  });

  it('getCalculation membulatkan pecahan peninggalan data lama (M-13)', async () => {
    const store = await freshStore();
    store.getState().addItem(makeProduct(), 'unit-sak');
    const { id } = store.getState().items[0];
    // Simulasi data lama ter-persist dengan pecahan.
    useCartStore.setState((s) => ({
      items: s.items.map((it) => (it.id === id ? { ...it, unitPrice: 85000.5, subtotal: 85000.5 } : it)),
    }));
    const calc = store.getState().getCalculation();
    expect(calc.subtotal).toBe(85001);
    expect(calc.grandTotal).toBe(85001);
    expect(Number.isInteger(calc.grandTotal)).toBe(true);
  });
});

describe('cart store — hold / resume / clear', () => {
  beforeEach(async () => {
    await resetStore();
  });

  it('holdCart memindahkan keranjang aktif ke held dan mengosongkan aktif', async () => {
    const store = await freshStore();
    store.getState().addItem(makeProduct(), 'unit-sak');
    store.getState().setCustomer('cust-1');
    store.getState().holdCart();
    const s = store.getState();
    expect(s.items).toHaveLength(0);
    expect(s.heldCarts).toHaveLength(1);
    expect(s.heldCarts[0].items).toHaveLength(1);
    expect(s.heldCarts[0].selectedCustomerId).toBe('cust-1');
  });

  it('holdCart pada keranjang kosong tidak membuat held cart', async () => {
    const store = await freshStore();
    store.getState().holdCart();
    expect(store.getState().heldCarts).toHaveLength(0);
  });

  it('resumeCart mengembalikan held cart dan menghapusnya dari daftar', async () => {
    const store = await freshStore();
    store.getState().addItem(makeProduct(), 'unit-sak');
    store.getState().holdCart();
    const heldId = store.getState().heldCarts[0].id;
    store.getState().resumeCart(heldId);
    const s = store.getState();
    expect(s.items).toHaveLength(1);
    expect(s.heldCarts).toHaveLength(0);
  });

  it('resumeCart dengan keranjang aktif terisi otomatis me-hold keranjang aktif dulu', async () => {
    const store = await freshStore();
    store.getState().addItem(makeProduct(), 'unit-sak');
    store.getState().holdCart();
    const heldId = store.getState().heldCarts[0].id;
    store.getState().addItem(makeProduct(), 'unit-kg');
    store.getState().resumeCart(heldId);
    const s = store.getState();
    expect(s.items).toHaveLength(1);
    expect(s.items[0].unitName).toBe('Sak');
    expect(s.heldCarts).toHaveLength(1);
    expect(s.heldCarts[0].items[0].unitName).toBe('Kg');
  });

  it('resumeCart id tak dikenal tidak mengubah apa-apa', async () => {
    const store = await freshStore();
    store.getState().addItem(makeProduct(), 'unit-sak');
    store.getState().resumeCart('HOLD-tidak-ada');
    expect(store.getState().items).toHaveLength(1);
  });

  it('removeHeldCart menghapus held cart yang dituju', async () => {
    const store = await freshStore();
    store.getState().addItem(makeProduct(), 'unit-sak');
    store.getState().holdCart();
    const heldId = store.getState().heldCarts[0].id;
    store.getState().removeHeldCart(heldId);
    expect(store.getState().heldCarts).toHaveLength(0);
  });

  it('clearAllCarts mengosongkan aktif DAN held cart (S-L01)', async () => {
    const store = await freshStore();
    store.getState().addItem(makeProduct(), 'unit-sak');
    store.getState().holdCart();
    store.getState().addItem(makeProduct(), 'unit-kg');
    store.getState().clearAllCarts();
    const s = store.getState();
    expect(s.items).toHaveLength(0);
    expect(s.heldCarts).toHaveLength(0);
    expect(s.selectedCustomerId).toBeNull();
    expect(s.discount).toBe(0);
  });
});

describe('cart store — persist (APK-LOG-02)', () => {
  beforeEach(async () => {
    await resetStore();
  });

  it('perubahan keranjang ditulis ke AsyncStorage dengan key cart-store-storage-v1', async () => {
    const store = await freshStore();
    store.getState().addItem(makeProduct(), 'unit-sak');
    // zustand persist menulis async — tunggu satu tick.
    await new Promise((r) => setTimeout(r, 0));
    const raw = await AsyncStorage.getItem(CART_STORAGE_KEY);
    expect(raw).not.toBeNull();
    const parsed = JSON.parse(raw as string);
    expect(parsed.state.items).toHaveLength(1);
    expect(parsed.state.items[0].productName).toBe('Semen Tonasa 50kg');
  });

  it('state tersimpan di-rehydrate (simulasi restart app)', async () => {
    const store = await freshStore();
    // Seed langsung payload persist seperti yang ditulis zustand persist
    // (format { state, version }) — seolah app sebelumnya menyimpan ini.
    const seeded = {
      state: {
        items: [],
        selectedCustomerId: 'cust-1',
        discount: 0,
        notes: '',
        tax: 0,
        heldCarts: [
          {
            id: 'HOLD-seeded',
            timestamp: '2026-12-07T00:00:00.000Z',
            items: [
              {
                id: 'prod-1-unit-sak-1',
                productId: 'prod-1',
                productCode: 'SMN-001',
                productName: 'Semen Tonasa 50kg',
                productUnitId: 'pu-sak',
                unitId: 'unit-sak',
                unitName: 'Sak',
                quantity: 2,
                unitPrice: 85000,
                discount: 0,
                subtotal: 170000,
                originalPrice: 85000,
                availableUnits: [],
              },
            ],
            selectedCustomerId: 'cust-1',
            discount: 0,
            notes: '',
          },
        ],
      },
      version: 0,
    };
    await AsyncStorage.setItem(CART_STORAGE_KEY, JSON.stringify(seeded));
    await store.persist.rehydrate();
    const s = store.getState();
    expect(s.heldCarts).toHaveLength(1);
    expect(s.heldCarts[0].items[0].productName).toBe('Semen Tonasa 50kg');
    expect(s.heldCarts[0].items[0].quantity).toBe(2);
    expect(s.selectedCustomerId).toBe('cust-1');
  });
});

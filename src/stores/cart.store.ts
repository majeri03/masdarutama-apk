/**
 * Cart Store - Zustand state for POS cart management
 *
 * APK-LOG-02 (audit 7 Des 2026): store ini di-persist ke AsyncStorage
 * (pola yang sama dengan notification.store.ts) supaya keranjang aktif
 * & held cart selamat dari app mati/crash/restart. Dibersihkan hanya
 * setelah checkout sukses (POSScreen memanggil clearCart()).
 */
import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { CartItem, Product, CartCalculation } from '../types';

export interface HeldCart {
  id: string;
  timestamp: string;
  items: CartItem[];
  selectedCustomerId: string | null;
  discount: number;
  notes: string;
}

interface CartState {
  items: CartItem[];
  selectedCustomerId: string | null;
  discount: number;
  notes: string;
  tax: number;
  heldCarts: HeldCart[];

  // Actions
  addItem: (product: Product, unitId: string) => void;
  removeItem: (cartItemId: string) => void;
  updateQuantity: (cartItemId: string, quantity: number) => void;
  updateItemDiscount: (cartItemId: string, discount: number) => void;
  updateItemUnit: (cartItemId: string, unitId: string) => void;
  // Ronde 3 (M-05): harga master bisa berubah sesudah barang masuk
  // keranjang — server menghitung ulang dari harga master, jadi harga
  // keranjang harus bisa disinkronkan sebelum checkout.
  updateItemPrice: (cartItemId: string, unitPrice: number) => void;
  setCustomer: (customerId: string | null) => void;
  setDiscount: (discount: number) => void;
  setNotes: (notes: string) => void;
  clearCart: () => void;
  // Ronde 3 (S-L01/M-09): bersihkan SEMUA keranjang saat logout —
  // aktif + yang di-hold. clearCart() saja mempertahankan held cart,
  // jadi pengguna berikutnya bisa melihat keranjang kasir sebelumnya.
  clearAllCarts: () => void;
  getCalculation: () => CartCalculation;
  holdCart: () => void;
  resumeCart: (heldCartId: string) => void;
  removeHeldCart: (heldCartId: string) => void;
}

export const useCartStore = create<CartState>()(
  persist(
    (set, get) => ({
  items: [],
  selectedCustomerId: null,
  discount: 0,
  notes: '',
  tax: 0,
  heldCarts: [],

  addItem: (product: Product, unitId: string) => {
    const state = get();
    const selectedUnit = product.productUnits.find((pu) => pu.unitId === unitId);
    if (!selectedUnit) return;

    // Check if the same product + unit combo already exists
    const existingIndex = state.items.findIndex(
      (item) => item.productId === product.id && item.unitId === unitId
    );

    if (existingIndex >= 0) {
      // Increment quantity
      const updated = [...state.items];
      updated[existingIndex] = {
        ...updated[existingIndex],
        quantity: updated[existingIndex].quantity + 1,
        subtotal:
          (updated[existingIndex].quantity + 1) * updated[existingIndex].unitPrice -
          updated[existingIndex].discount,
      };
      set({ items: updated });
      return;
    }

    const availableUnits = product.productUnits.map((pu) => ({
      id: pu.id,
      unitId: pu.unitId,
      unitName: pu.unit.name,
      conversionFactor: pu.conversionValue,
      price: pu.sellPrice,
      isBase: pu.isPrimary,
    }));

    const newItem: CartItem = {
      id: `${product.id}-${unitId}-${Date.now()}`,
      productId: product.id,
      productCode: product.code,
      productName: product.name,
      productUnitId: selectedUnit.id,
      unitId: unitId,
      unitName: selectedUnit.unit.name,
      quantity: 1,
      unitPrice: selectedUnit.sellPrice,
      discount: 0,
      subtotal: selectedUnit.sellPrice,
      originalPrice: selectedUnit.sellPrice,
      availableUnits,
    };

    set({ items: [...state.items, newItem] });
  },

  removeItem: (cartItemId: string) => {
    set({ items: get().items.filter((item) => item.id !== cartItemId) });
  },

  updateQuantity: (cartItemId: string, quantity: number) => {
    // Ronde 3 (M-18): tolak NaN/pecahan di store — server hanya menerima
    // qty bilangan bulat (zod int), jadi qty pecahan pasti gagal di
    // checkout dengan pesan generik. UI juga menolaknya dengan pesan.
    if (!Number.isFinite(quantity) || quantity < 1 || !Number.isInteger(quantity)) return;
    set({
      items: get().items.map((item) => {
        if (item.id !== cartItemId) return item;
        // QA fix M-30: diskon ikut dibatasi saat qty turun, supaya subtotal
        // tidak negatif (mis. qty 1 x Rp10.000 dengan diskon Rp15.000).
        const discount = Math.min(item.discount, quantity * item.unitPrice);
        return { ...item, quantity, discount, subtotal: quantity * item.unitPrice - discount };
      }),
    });
  },

  updateItemDiscount: (cartItemId: string, discount: number) => {
    set({
      items: get().items.map((item) => {
        if (item.id !== cartItemId) return item;
        // QA fix M-30: diskon per-item dibatasi 0..(qty x harga). Tanpa
        // batas ini subtotal bisa negatif dan checkout gagal dengan pesan
        // generik dari server.
        const clamped = Math.max(0, Math.min(discount || 0, item.quantity * item.unitPrice));
        return { ...item, discount: clamped, subtotal: item.quantity * item.unitPrice - clamped };
      }),
    });
  },

  updateItemUnit: (cartItemId: string, unitId: string) => {
    set({
      items: get().items.map((item) => {
        if (item.id !== cartItemId) return item;
        const newUnit = item.availableUnits.find((u) => u.unitId === unitId);
        if (!newUnit) return item;
        // QA fix M-30: ganti satuan ke yang lebih murah juga bisa membuat
        // subtotal negatif — batasi diskon ke harga baru.
        const discount = Math.min(item.discount, item.quantity * newUnit.price);
        return {
          ...item,
          unitId: newUnit.unitId,
          unitName: newUnit.unitName,
          productUnitId: newUnit.id,
          unitPrice: newUnit.price,
          originalPrice: newUnit.price,
          discount,
          subtotal: item.quantity * newUnit.price - discount,
        };
      }),
    });
  },

  // Ronde 3 (M-05): sinkronkan harga item ke harga master terbaru.
  // Diskon ikut dibatasi supaya subtotal tidak negatif; harga tidak
  // valid (NaN/negatif) ditolak diam-diam.
  updateItemPrice: (cartItemId: string, unitPrice: number) => {
    if (!Number.isFinite(unitPrice) || unitPrice < 0) return;
    set({
      items: get().items.map((item) => {
        if (item.id !== cartItemId) return item;
        const discount = Math.min(item.discount, item.quantity * unitPrice);
        return {
          ...item,
          unitPrice,
          originalPrice: unitPrice,
          discount,
          subtotal: item.quantity * unitPrice - discount,
        };
      }),
    });
  },

  setCustomer: (customerId) => set({ selectedCustomerId: customerId }),
  // QA fix M-30: diskon global (pelanggan) dibatasi 0..(subtotal - diskon item).
  setDiscount: (discount) =>
    set((state) => {
      const gross = state.items.reduce((sum, item) => sum + item.quantity * item.unitPrice, 0);
      const itemDiscount = state.items.reduce((sum, item) => sum + item.discount, 0);
      const maxDiscount = Math.max(0, gross - itemDiscount);
      return { discount: Math.max(0, Math.min(discount || 0, maxDiscount)) };
    }),
  setNotes: (notes) => set({ notes }),

  clearCart: () =>
    set({
      items: [],
      selectedCustomerId: null,
      discount: 0,
      notes: '',
      tax: 0,
    }),

  clearAllCarts: () =>
    set({
      items: [],
      selectedCustomerId: null,
      discount: 0,
      notes: '',
      tax: 0,
      heldCarts: [],
    }),

  getCalculation: () => {
    const state = get();
    // Ronde 3 (M-13): bulatkan ke Rupiah bulat — server membulatkan
    // diskon/pajak/grand total, dan data lama yang ter-persist bisa
    // membawa pecahan; tanpa ini tampil vs tersimpan bisa selisih Rp 1.
    const round = (n: number) => (Number.isFinite(n) ? Math.round(n) : 0);
    const subtotal = round(state.items.reduce((sum, item) => sum + item.quantity * item.unitPrice, 0));
    const itemDiscount = round(state.items.reduce((sum, item) => sum + item.discount, 0));
    const totalDiscount = round(itemDiscount + state.discount);
    const tax = round(state.tax);
    const grandTotal = subtotal - totalDiscount + tax;

    return {
      subtotal,
      itemDiscount,
      totalDiscount,
      customerDiscount: round(state.discount),
      tax,
      grandTotal: Math.max(0, grandTotal),
    };
  },

  holdCart: () => {
    const state = get();
    if (state.items.length === 0) return;

    const newHeldCart: HeldCart = {
      id: `HOLD-${Date.now()}`,
      timestamp: new Date().toISOString(),
      items: [...state.items],
      selectedCustomerId: state.selectedCustomerId,
      discount: state.discount,
      notes: state.notes,
    };

    set({
      heldCarts: [...state.heldCarts, newHeldCart],
      items: [],
      selectedCustomerId: null,
      discount: 0,
      notes: '',
      tax: 0,
    });
  },

  resumeCart: (heldCartId: string) => {
    const state = get();
    const held = state.heldCarts.find((hc) => hc.id === heldCartId);
    if (!held) return;

    // If current cart has items, we should put them back to hold before resuming?
    // For now, let's just clear current cart or assume user already held it.
    // Actually, a better UX: if current cart is not empty, hold it first automatically.
    let updatedHeld = state.heldCarts.filter((hc) => hc.id !== heldCartId);
    
    if (state.items.length > 0) {
      updatedHeld = [
        ...updatedHeld,
        {
          id: `HOLD-${Date.now()}`,
          timestamp: new Date().toISOString(),
          items: [...state.items],
          selectedCustomerId: state.selectedCustomerId,
          discount: state.discount,
          notes: state.notes,
        }
      ];
    }

    set({
      items: held.items,
      selectedCustomerId: held.selectedCustomerId,
      discount: held.discount,
      notes: held.notes,
      heldCarts: updatedHeld,
    });
  },

  removeHeldCart: (heldCartId: string) => {
    set({
      heldCarts: get().heldCarts.filter((hc) => hc.id !== heldCartId),
    });
  },
    }),
    {
      name: 'cart-store-storage-v1',
      storage: createJSONStorage(() => AsyncStorage),
      // Hanya data yang dipersist; fungsi (actions) & hasil hitung
      // tidak ikut tersimpan.
      partialize: (state) => ({
        items: state.items,
        selectedCustomerId: state.selectedCustomerId,
        discount: state.discount,
        notes: state.notes,
        tax: state.tax,
        heldCarts: state.heldCarts,
      }),
    },
  ),
);

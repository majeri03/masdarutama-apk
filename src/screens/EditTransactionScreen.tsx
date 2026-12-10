import React, { useState, useEffect, useCallback } from 'react';
import { View, Text, StyleSheet, ScrollView, TouchableOpacity, TextInput, ActivityIndicator, Modal, FlatList, KeyboardAvoidingView, Platform, Alert } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { Colors, FontSize } from '../constants/theme';
import api from '../services/api';
import { salesService } from '../services/sales.service';
import { productService } from '../services/product.service';
import { AppToast } from '../utils/toast';
import { parseQuantity, parseRupiah } from '../utils/moneyInput';
import { useAuthStore } from '../stores/auth.store';
import { useNavigation, useRoute } from '@react-navigation/native';

interface EditItem {
  id: string;
  productId: string;
  productName: string;
  productCode: string;
  // productUnitId adalah ID row di tabel ProductUnit (bukan unitId/Unit.id)
  productUnitId: string;
  unitId: string;
  unitName: string;
  quantity: number;
  unitPrice: number;
  discount: number;
  subtotal: number;
  availableUnits: Array<{
    id: string;       // ProductUnit.id
    unitId: string;   // Unit.id
    unit: { name: string; symbol: string | null };
    sellPrice: number;
    isPrimary: boolean;
  }>;
}

export const EditTransactionScreen = () => {
  const navigation = useNavigation<any>();
  const route = useRoute<any>();
  const { saleId } = route.params ?? {};
  // APK-SEC-03 (audit 7 Des 2026): gerbang role DI LAYAR INI, bukan hanya
  // di layar pemanggil — edit transaksi adalah tulis, hanya ADMIN+.
  // Biometrik perangkat bukan gerbang (sidik jari siapa pun yang
  // terdaftar di HP lolos); server tetap penegak akhir (403 → kembali).
  const hasMinRole = useAuthStore((state) => state.hasMinRole);

  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  const [saleData, setSaleData] = useState<any>(null);
  const [customers, setCustomers] = useState<any[]>([]);
  const [allProducts, setAllProducts] = useState<any[]>([]);

  const [selectedCustomerId, setSelectedCustomerId] = useState<string>('');
  const [items, setItems] = useState<EditItem[]>([]);
  // Ronde 3 (S-V01): snapshot awal untuk konfirmasi "buang perubahan"
  // saat Back ditekan di tengah edit.
  const initialSnapshotRef = React.useRef<string | null>(null);
  const [paymentMethod, setPaymentMethod] = useState<string>('CASH');
  const [paidAmount, setPaidAmount] = useState<string>('0');
  const [notes, setNotes] = useState<string>('');

  const [showProductModal, setShowProductModal] = useState(false);
  const [showCustomerModal, setShowCustomerModal] = useState(false);
  const [productSearch, setProductSearch] = useState('');
  const [customerSearch, setCustomerSearch] = useState('');

  const fetchInitialData = useCallback(async () => {
    setLoading(true);
    try {
      // Fetch produk dan customer dulu, baru fetch sale agar availableUnits tersedia
      const [custRes, prodRes] = await Promise.all([
        api.get('/api/customers'),
        productService.getProducts({ limit: 500, isActive: true })
      ]);

      // WS-2 (paket ke-5): /api/customers bisa mengembalikan array polos
      // ATAU { customers: [...] } (masterService.getCustomers menormalisasi
      // kedua bentuk itu). Tanpa normalisasi di sini, customers jadi objek
      // dan customers.filter/find di bawah melempar TypeError → layar crash.
      const rawCustomers = custRes.data?.success ? custRes.data.data : [];
      const loadedCustomers = Array.isArray(rawCustomers) ? rawCustomers : rawCustomers?.customers || [];
      const loadedProducts = prodRes.success && prodRes.data?.products ? prodRes.data.products : [];

      setCustomers(loadedCustomers);
      setAllProducts(loadedProducts);

      // Sekarang fetch sale - produk sudah tersedia di closure
      const saleRes = await salesService.getSaleById(saleId);

      if (saleRes.success && saleRes.data) {
        const sd = saleRes.data;
        setSaleData(sd);
        setSelectedCustomerId(sd.customerId || '');
        setPaymentMethod(sd.paymentMethod || 'CASH');
        setPaidAmount(String(sd.paidAmount ?? 0));
        setNotes(sd.notes || '');

        // Map sale items → resolve productUnitId & availableUnits dari data produk
        const mappedItems: EditItem[] = sd.saleItems.map((si: any) => {
          const matchedProduct = loadedProducts.find((p: any) => p.id === si.productId);
          const availableUnits = matchedProduct?.productUnits ?? [];
          
          // Cari ProductUnit.id yang cocok berdasarkan unitId (Unit.id)
          const matchedPU = availableUnits.find((pu: any) => pu.unitId === si.unitId);
          const productUnitId = matchedPU?.id ?? '';
          const unitName = matchedPU?.unit?.name ?? si.unit?.name ?? '';

          return {
            id: si.id,
            productId: si.productId,
            productName: si.product?.name ?? '',
            productCode: si.product?.code ?? '',
            productUnitId,
            unitId: si.unitId,
            unitName,
            quantity: si.quantity,
            unitPrice: si.unitPrice,
            discount: si.discount,
            subtotal: si.subtotal,
            availableUnits,
          };
        });
        setItems(mappedItems);
        // Ronde 3 (M-07): produk yang tidak ada di 500 produk aktif
        // pertama (nonaktif / di luar limit) membuat barisnya macet
        // permanen (satuan kosong -> simpan selalu ditolak). Ambil
        // produk itu satu per satu — endpoint detail tidak memfilter
        // isActive dan tidak kena limit.
        const missingIds = [...new Set(
          mappedItems.filter((m) => m.availableUnits.length === 0).map((m) => m.productId),
        )];
        if (missingIds.length > 0) {
          const results = await Promise.allSettled(
            missingIds.map((id) => productService.getProductById(id)),
          );
          const byId = new Map<string, any>();
          results.forEach((r, i) => {
            if (r.status === 'fulfilled' && r.value.success && (r.value as any).data) {
              byId.set(missingIds[i], (r.value as any).data);
            }
          });
          if (byId.size > 0) {
            mappedItems.forEach((m) => {
              const prod = byId.get(m.productId);
              if (prod?.productUnits?.length) {
                m.availableUnits = prod.productUnits;
                const pu = prod.productUnits.find((p: any) => p.unitId === m.unitId);
                if (pu) {
                  m.productUnitId = pu.id;
                  m.unitName = pu.unit?.name ?? m.unitName;
                }
              }
            });
            setItems([...mappedItems]);
          }
          const stillStuck = mappedItems.filter((m) => !m.productUnitId);
          if (stillStuck.length > 0) {
            AppToast.info(
              'Perhatian',
              `Produk "${stillStuck[0].productName || 'tidak dikenal'}" tidak lagi tersedia — satuannya tidak bisa diubah. Hapus barisnya bila tidak diperlukan.`,
            );
          }
        }
        initialSnapshotRef.current = JSON.stringify({
          items: mappedItems,
          customerId: sd.customerId || '',
          paymentMethod: sd.paymentMethod || 'CASH',
          paidAmount: String(sd.paidAmount ?? 0),
          notes: sd.notes || '',
        });
      } else {
        AppToast.error('Error', 'Gagal memuat data transaksi');
        navigation.goBack();
      }
    } catch (e) {
      console.error('[EditTransaction] fetchInitialData:', e);
      AppToast.error('Error', 'Gagal memuat data');
      navigation.goBack();
    } finally {
      setLoading(false);
    }
  }, [saleId]);

  useEffect(() => {
    if (!hasMinRole('ADMIN')) {
      AppToast.error('Akses Ditolak', 'Edit transaksi hanya untuk Admin.');
      navigation.goBack();
      return;
    }
    fetchInitialData();
  }, [fetchInitialData, hasMinRole, navigation]);

  // Ronde 3 (S-V01): Back (tombol HP / gesture / header) di tengah edit
  // tidak lagi membuang perubahan diam-diam — tanya dulu bila ada
  // perubahan yang belum disimpan.
  useEffect(() => {
    const unsub = navigation.addListener('beforeRemove', (e: any) => {
      if (!initialSnapshotRef.current) return;
      const current = JSON.stringify({
        items,
        customerId: selectedCustomerId,
        paymentMethod,
        paidAmount,
        notes,
      });
      if (current === initialSnapshotRef.current) return;
      e.preventDefault();
      Alert.alert(
        'Buang Perubahan?',
        'Perubahan yang belum disimpan akan hilang.',
        [
          { text: 'Batal', style: 'cancel' },
          { text: 'Buang', style: 'destructive', onPress: () => navigation.dispatch(e.data.action) },
        ],
      );
    });
    return unsub;
  }, [navigation, items, selectedCustomerId, paymentMethod, paidAmount, notes]);

  const handleAddProduct = (product: any) => {
    const primaryUnit = product.productUnits.find((u: any) => u.isPrimary) || product.productUnits[0];
    if (!primaryUnit) {
      AppToast.error('Error', 'Produk tidak memiliki satuan yang valid');
      return;
    }
    const newItem: EditItem = {
      id: `new-${Date.now()}`,
      productId: product.id,
      productName: product.name,
      productCode: product.code,
      productUnitId: primaryUnit.id,
      unitId: primaryUnit.unitId,
      unitName: primaryUnit.unit?.name ?? '',
      quantity: 1,
      unitPrice: Number(primaryUnit.sellPrice) || 0,
      discount: 0,
      subtotal: Number(primaryUnit.sellPrice) || 0,
      availableUnits: product.productUnits,
    };
    setItems(prev => [...prev, newItem]);
    setShowProductModal(false);
    setProductSearch('');
  };

  const updateItemUnit = (index: number, pu: any) => {
    setItems(prev => {
      const updated = [...prev];
      const newPrice = Number(pu.sellPrice) || updated[index].unitPrice;
      // WS-2 (paket ke-5): batasi diskon ke harga baru (pola QA M-30 di
      // cart.store) supaya subtotal tidak negatif saat pindah ke satuan
      // yang lebih murah.
      const discount = Math.min(updated[index].discount, updated[index].quantity * newPrice);
      updated[index] = {
        ...updated[index],
        productUnitId: pu.id,
        unitId: pu.unitId,
        unitName: pu.unit?.name ?? '',
        unitPrice: newPrice,
        discount,
        subtotal: Math.max(0, updated[index].quantity * newPrice - discount),
      };
      return updated;
    });
  };

  const updateItemField = (index: number, field: 'quantity' | 'unitPrice' | 'discount', rawValue: string) => {
    // Ronde 3 (M-06): Number('abc') || 0 diam-diam menolkan field, qty
    // pecahan ("1,5") dan harga negatif lolos. Parse id-ID; ketikan
    // tidak valid dibiarkan pada nilai lama (tidak diubah diam-diam).
    const parsed = field === 'quantity' ? parseQuantity(rawValue) : parseRupiah(rawValue);
    if (parsed === null) return;
    if (field === 'quantity' && (!Number.isInteger(parsed) || parsed < 1)) {
      AppToast.info('Perhatian', 'Kuantitas harus bilangan bulat minimal 1.');
      return;
    }
    if ((field === 'unitPrice' || field === 'discount') && parsed < 0) return;
    const value = parsed;
    setItems(prev => {
      const updated = [...prev];
      const item = { ...updated[index], [field]: value };
      // WS-2 (paket ke-5): batasi diskon 0..(qty x harga) seperti QA M-30
      // di cart.store — tanpa batas ini subtotal bisa negatif. Diterapkan
      // untuk semua field (qty/harga turun pun bisa membuat diskon lama
      // melebihi total baris).
      item.discount = Math.max(0, Math.min(item.discount, item.quantity * item.unitPrice));
      item.subtotal = Math.max(0, item.quantity * item.unitPrice - item.discount);
      updated[index] = item;
      return updated;
    });
  };

  const totalAmount = items.reduce((sum, i) => sum + i.quantity * i.unitPrice, 0);
  const totalDiscount = items.reduce((sum, i) => sum + i.discount, 0);
  const grandTotal = Math.max(0, totalAmount - totalDiscount);
  // Ronde 3 (M-06/M-17): jumlah bayar diparse sekali sebagai Rupiah
  // id-ID ("100.000" = Rp 100.000, "abc" = tidak valid) dan dipakai
  // simpan + tampilan supaya tidak beda.
  const paidNum = parseRupiah(paidAmount);

  const handleSubmit = async () => {
    // Ronde 3 (M-12): guard di dalam fungsi, bukan hanya di tombol.
    if (submitting) return;
    if (!selectedCustomerId) return AppToast.error('Peringatan', 'Pilih customer terlebih dahulu');
    if (items.length === 0) return AppToast.error('Peringatan', 'Tambahkan minimal 1 barang');

    // WS-2 (paket ke-5): tolak barang dengan qty < 1 (mis. field qty
    // dikosongkan saat mengetik). POS menolak qty < 1; tanpa validasi ini
    // transaksi tersimpan dengan item qty 0.
    const badQty = items.find(i => !i.quantity || i.quantity < 1);
    if (badQty) {
      return AppToast.error('Peringatan', `Qty "${badQty.productName}" harus minimal 1`);
    }

    // WS-2 (paket ke-5): Piutang (CREDIT) tidak boleh untuk pelanggan UMUM
    // — aturan yang sama seperti QA M-29 di POS. Tanpa penjaga ini, edit
    // bisa mengubah transaksi tunai menjadi piutang tanpa identitas.
    if (paymentMethod === 'CREDIT') {
      const cust = customers.find(c => c.id === selectedCustomerId);
      const isUmum = (cust?.type || '').toUpperCase() === 'UMUM' || (cust?.name || '').toUpperCase() === 'UMUM';
      if (isUmum) {
        return AppToast.error('Peringatan', 'Piutang tidak bisa untuk pelanggan UMUM. Pilih pelanggan terdaftar dulu, atau ubah ke Tunai.');
      }
    }

    const missingUnit = items.find(i => !i.productUnitId);
    if (missingUnit) {
      return AppToast.error('Peringatan', `Satuan produk "${missingUnit.productName}" tidak valid`);
    }

    // Ronde 3 (M-06): jumlah bayar tidak valid / kurang bayar tunai /
    // DP melebihi total ditolak di sini, bukan oleh server.
    if (paidNum === null) {
      return AppToast.error('Peringatan', 'Jumlah bayar tidak valid. Masukkan angka Rupiah bulat (mis. 100000).');
    }
    if (paymentMethod === 'CASH' && paidNum < grandTotal) {
      return AppToast.error('Peringatan', 'Jumlah bayar kurang dari grand total.');
    }
    if (paymentMethod === 'CREDIT' && paidNum > grandTotal) {
      return AppToast.error('Peringatan', 'DP tidak boleh melebihi grand total.');
    }

    setSubmitting(true);
    try {
      const payload = {
        customerId: selectedCustomerId,
        paymentMethod,
        totalAmount,
        discount: totalDiscount,
        // Ronde 3 (M-06): pajak lama dipertahankan — sebelumnya selalu
        // dikirim 0 sehingga pajak transaksi lama terhapus diam-diam.
        tax: Number(saleData?.tax) || 0,
        grandTotal,
        paidAmount: paidNum,
        changeAmount: Math.max(0, paidNum - grandTotal),
        notes,
        items: items.map(i => ({
          productId: i.productId,
          productUnitId: i.productUnitId,   // ID row ProductUnit yang benar
          quantity: i.quantity,
          unitPrice: i.unitPrice,
          discount: i.discount,
          subtotal: i.subtotal,
        })),
      };

      const res = await api.put(`/api/sales/${saleId}`, payload);
      if (res.data.success) {
        AppToast.success('Berhasil', res.data.message || 'Transaksi berhasil diedit');
        // Tandai sudah tersimpan supaya konfirmasi Back tidak muncul.
        initialSnapshotRef.current = JSON.stringify({
          items,
          customerId: selectedCustomerId,
          paymentMethod,
          paidAmount,
          notes,
        });
        navigation.goBack();
      } else {
        AppToast.error('Gagal', res.data.error || res.data.message || 'Terjadi kesalahan');
      }
    } catch (e: any) {
      // APK-SEC-03: server menolak (403) → jangan diam di layar edit.
      if (e.response?.status === 403) {
        AppToast.error('Akses Ditolak', 'Anda tidak berhak mengedit transaksi ini.');
        navigation.goBack();
        return;
      }
      const msg = e.response?.data?.error || e.response?.data?.message || 'Terjadi kesalahan saat menyimpan';
      AppToast.error('Error', msg);
    } finally {
      setSubmitting(false);
    }
  };

  const filteredProducts = allProducts.filter(p =>
    p.name.toLowerCase().includes(productSearch.toLowerCase()) ||
    p.code.toLowerCase().includes(productSearch.toLowerCase())
  );

  const filteredCustomers = customers.filter(c =>
    c.name.toLowerCase().includes(customerSearch.toLowerCase())
  );

  if (loading) {
    return (
      <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: 'transparent' }}>
        <ActivityIndicator size="large" color={Colors.primaryStart} />
        <Text style={{ marginTop: 12, color: Colors.textSecondary }}>Memuat data transaksi...</Text>
      </View>
    );
  }

  return (
    <SafeAreaView style={styles.container}>
      {/* Header */}
      <View style={styles.header}>
        <TouchableOpacity
          onPress={() => navigation.goBack()}
          style={{ padding: 4 }}
          hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
          accessible
          accessibilityRole="button"
          accessibilityLabel="Kembali ke riwayat"
        >
          <Ionicons name="arrow-back" size={24} color={Colors.textPrimary} />
        </TouchableOpacity>
        <View style={{ flex: 1, marginLeft: 12 }}>
          <Text style={styles.title}>Edit Transaksi</Text>
          {saleData && <Text style={{ fontSize: FontSize.xs, color: Colors.textTertiary }}>{saleData.invoiceNumber}</Text>}
        </View>
      </View>

      {/* UI-007 (kat. B): KeyboardAvoidingView — keyboard tidak lagi
          menutupi input bawah & tombol Simpan. */}
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
      <ScrollView contentContainerStyle={{ padding: 16, gap: 12 }} keyboardShouldPersistTaps="handled">
        {/* Customer */}
        <View style={styles.card}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
            <Text style={styles.label}>Customer</Text>
            <TouchableOpacity
              onPress={() => setShowCustomerModal(true)}
              hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
              accessible
              accessibilityRole="button"
              accessibilityLabel="Ubah customer"
            >
              <Text style={{ color: Colors.primaryStart, fontWeight: 'bold', fontSize: FontSize.sm }}>Ubah</Text>
            </TouchableOpacity>
          </View>
          <Text style={{ marginTop: 6, color: Colors.textPrimary }}>
            {customers.find(c => c.id === selectedCustomerId)?.name || '— Belum dipilih —'}
          </Text>
        </View>

        {/* Items */}
        <View style={styles.card}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
            <Text style={styles.label}>Daftar Barang</Text>
            <TouchableOpacity
              onPress={() => setShowProductModal(true)}
              style={styles.addBtn}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              accessible
              accessibilityRole="button"
              accessibilityLabel="Tambah barang"
            >
              <Ionicons name="add" size={16} color="#fff" />
              <Text style={{ color: '#fff', fontSize: FontSize.xs, fontWeight: 'bold' }}>Tambah</Text>
            </TouchableOpacity>
          </View>

          {items.length === 0 && (
            <Text style={{ textAlign: 'center', color: Colors.textTertiary, paddingVertical: 16 }}>Belum ada barang. Tap "Tambah" di atas.</Text>
          )}

          {items.map((item, idx) => (
            <View key={item.id} style={styles.itemCard}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start' }}>
                <View style={{ flex: 1 }}>
                  <Text style={{ fontWeight: 'bold', fontSize: FontSize.sm }}>{item.productName}</Text>
                  <Text style={{ fontSize: FontSize.xs, color: Colors.textTertiary }}>{item.productCode}</Text>
                </View>
                {/* UI-007 (kat. C): hapus barang tanpa sengaja = data
                    transaksi hilang — minta konfirmasi dulu. */}
                <TouchableOpacity
                  onPress={() =>
                    Alert.alert(
                      'Hapus Barang?',
                      `Hapus "${item.productName}" dari transaksi ini?`,
                      [
                        { text: 'Batal', style: 'cancel' },
                        {
                          text: 'Hapus',
                          style: 'destructive',
                          onPress: () => setItems(prev => prev.filter((_, i) => i !== idx)),
                        },
                      ]
                    )
                  }
                  style={{ padding: 4 }}
                  hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                  accessible
                  accessibilityRole="button"
                  accessibilityLabel={`Hapus barang ${item.productName}`}
                >
                  <Ionicons name="trash-outline" size={18} color={Colors.error} />
                </TouchableOpacity>
              </View>

              {/* Unit selector */}
              {item.availableUnits.length > 1 && (
                <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginTop: 8 }} contentContainerStyle={{ gap: 6 }}>
                  {item.availableUnits.map(pu => (
                    <TouchableOpacity
                      key={pu.id}
                      style={[styles.unitChip, item.productUnitId === pu.id && styles.unitChipActive]}
                      onPress={() => updateItemUnit(idx, pu)}
                    >
                      <Text style={[styles.unitChipText, item.productUnitId === pu.id && styles.unitChipTextActive]}>
                        {pu.unit?.name}
                      </Text>
                    </TouchableOpacity>
                  ))}
                </ScrollView>
              )}
              {item.availableUnits.length === 1 && (
                <Text style={{ fontSize: FontSize.xs, color: Colors.textTertiary, marginTop: 4 }}>Satuan: {item.unitName}</Text>
              )}

              <View style={{ flexDirection: 'row', gap: 8, marginTop: 10 }}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.smallLabel}>Qty</Text>
                  <TextInput
                    style={styles.input}
                    keyboardType="numeric"
                    value={String(item.quantity)}
                    onChangeText={(t) => updateItemField(idx, 'quantity', t)}
                  />
                </View>
                <View style={{ flex: 2 }}>
                  <Text style={styles.smallLabel}>Harga Satuan</Text>
                  <TextInput
                    style={styles.input}
                    keyboardType="numeric"
                    value={String(item.unitPrice)}
                    onChangeText={(t) => updateItemField(idx, 'unitPrice', t)}
                  />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.smallLabel}>Diskon</Text>
                  <TextInput
                    style={styles.input}
                    keyboardType="numeric"
                    value={String(item.discount)}
                    onChangeText={(t) => updateItemField(idx, 'discount', t)}
                  />
                </View>
              </View>
              <Text style={{ marginTop: 6, textAlign: 'right', fontWeight: 'bold', color: Colors.primaryStart }}>
                Subtotal: Rp {item.subtotal.toLocaleString('id-ID')}
              </Text>
            </View>
          ))}
        </View>

        {/* Pembayaran */}
        <View style={styles.card}>
          <Text style={styles.label}>Metode Pembayaran</Text>
          <View style={{ flexDirection: 'row', gap: 8, marginTop: 8, flexWrap: 'wrap' }}>
            {[
              { label: 'Tunai', value: 'CASH' },
              { label: 'Piutang', value: 'CREDIT' },
              { label: 'Transfer', value: 'TRANSFER' },
              { label: 'Debit', value: 'DEBIT_CARD' },
              { label: 'QRIS', value: 'QRIS' },
            ].map(opt => (
              <TouchableOpacity
                key={opt.value}
                style={[styles.methodBtn, paymentMethod === opt.value && styles.methodBtnActive]}
                onPress={() => setPaymentMethod(opt.value)}
              >
                <Text style={[styles.methodBtnText, paymentMethod === opt.value && styles.methodBtnTextActive]}>
                  {opt.label}
                </Text>
              </TouchableOpacity>
            ))}
          </View>

          <View style={{ marginTop: 12 }}>
            <Text style={styles.label}>Jumlah Dibayar</Text>
            <TextInput
              style={[styles.input, { marginTop: 4 }]}
              keyboardType="numeric"
              value={paidAmount}
              onChangeText={setPaidAmount}
              placeholder="0"
              placeholderTextColor={Colors.textTertiary}
            />
          </View>
        </View>

        {/* Catatan */}
        <View style={styles.card}>
          <Text style={styles.label}>Catatan</Text>
          <TextInput
            style={[styles.input, { marginTop: 4, minHeight: 60, textAlignVertical: 'top' }]}
            value={notes}
            onChangeText={setNotes}
            placeholder="Catatan tambahan..."
            placeholderTextColor={Colors.textTertiary}
            multiline
          />
        </View>

        {/* Summary */}
        <View style={[styles.card, { backgroundColor: Colors.primaryStart + '15' }]}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
            <Text style={{ color: Colors.textSecondary }}>Subtotal</Text>
            <Text>Rp {totalAmount.toLocaleString('id-ID')}</Text>
          </View>
          {totalDiscount > 0 && (
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: 4 }}>
              <Text style={{ color: Colors.textSecondary }}>Total Diskon</Text>
              <Text style={{ color: Colors.error }}>- Rp {totalDiscount.toLocaleString('id-ID')}</Text>
            </View>
          )}
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: 8, borderTopWidth: 1, borderColor: Colors.border, paddingTop: 8 }}>
            <Text style={{ fontWeight: 'bold', fontSize: FontSize.md }}>Grand Total</Text>
            <Text style={{ fontWeight: 'bold', fontSize: FontSize.md, color: Colors.primaryStart }}>
              Rp {grandTotal.toLocaleString('id-ID')}
            </Text>
          </View>
          {/* UI-007 (kat. E): untuk Piutang, "Kembalian" salah kaprah —
              yang tersisa adalah utang (Sisa Piutang), bukan kembalian.
              Ronde 3 (M-17): DP melebihi total pada CREDIT juga bukan
              kembalian — tampilkan Lunas Rp 0. */}
          {(paidNum ?? 0) > 0 && (
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: 4 }}>
              <Text style={{ color: Colors.textSecondary }}>
                {paymentMethod === 'CREDIT' && (paidNum ?? 0) < grandTotal
                  ? 'Sisa Piutang'
                  : paymentMethod === 'CREDIT'
                    ? 'Lunas'
                    : 'Kembalian'}
              </Text>
              <Text
                style={{
                  color: paymentMethod === 'CREDIT' && (paidNum ?? 0) < grandTotal ? Colors.error : Colors.success,
                }}
              >
                Rp {paymentMethod === 'CREDIT' && (paidNum ?? 0) < grandTotal
                  ? (grandTotal - (paidNum ?? 0)).toLocaleString('id-ID')
                  : paymentMethod === 'CREDIT'
                    ? '0'
                    : Math.max(0, (paidNum ?? 0) - grandTotal).toLocaleString('id-ID')}
              </Text>
            </View>
          )}
        </View>
      </ScrollView>

      {/* Tombol Simpan */}
      <View style={{ padding: 16, backgroundColor: Colors.surface, borderTopWidth: 1, borderColor: Colors.border }}>
        <TouchableOpacity
          style={styles.saveBtn}
          onPress={handleSubmit}
          disabled={submitting}
          accessible
          accessibilityRole="button"
          accessibilityLabel="Simpan perubahan transaksi"
          accessibilityState={{ disabled: submitting }}
        >
          {submitting
            ? <ActivityIndicator color="#fff" />
            : <Text style={{ color: '#fff', fontWeight: 'bold', textAlign: 'center', fontSize: FontSize.md }}>Simpan Perubahan</Text>
          }
        </TouchableOpacity>
      </View>
      </KeyboardAvoidingView>

      {/* Modal Pilih Produk */}
      <Modal visible={showProductModal} animationType="slide" onRequestClose={() => setShowProductModal(false)}>
        <SafeAreaView style={{ flex: 1, backgroundColor: Colors.background }}>
          <View style={styles.modalHeader}>
            <TouchableOpacity
              onPress={() => { setShowProductModal(false); setProductSearch(''); }}
              hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
              accessible
              accessibilityRole="button"
              accessibilityLabel="Tutup pilih produk"
            >
              <Ionicons name="close" size={24} color={Colors.textPrimary} />
            </TouchableOpacity>
            <Text style={styles.modalTitle}>Pilih Produk</Text>
            <View style={{ width: 24 }} />
          </View>
          <View style={styles.searchBar}>
            <Ionicons name="search" size={18} color={Colors.textTertiary} />
            <TextInput
              style={styles.searchInput}
              placeholder="Cari nama / kode produk..."
              placeholderTextColor={Colors.textTertiary}
              value={productSearch}
              onChangeText={setProductSearch}
              returnKeyType="search"
              accessibilityLabel="Cari produk"
            />
          </View>
          {/* UI-007 (kat. G): ScrollView+map → FlatList supaya daftar
              produk panjang tervirtualisasi; autoFocus dihapus supaya
              keyboard tidak otomatis menutupi daftar saat modal dibuka. */}
          <FlatList
            style={{ flex: 1 }}
            data={filteredProducts}
            keyExtractor={(p) => p.id}
            contentContainerStyle={{ paddingBottom: 24 }}
            keyboardShouldPersistTaps="handled"
            ListEmptyComponent={
              <Text style={{ textAlign: 'center', padding: 24, color: Colors.textTertiary }}>Produk tidak ditemukan</Text>
            }
            renderItem={({ item: p }) => (
              <TouchableOpacity
                style={{ padding: 16, borderBottomWidth: 1, borderColor: Colors.border, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}
                onPress={() => handleAddProduct(p)}
                accessible
                accessibilityRole="button"
                accessibilityLabel={`Tambah ${p.name}, stok ${p.currentStock}`}
              >
                <View style={{ flex: 1, flexShrink: 1, marginRight: 8 }}>
                  <Text style={{ fontWeight: 'bold', color: Colors.textPrimary }} numberOfLines={2}>{p.name}</Text>
                  <Text style={{ fontSize: FontSize.xs, color: Colors.textTertiary }}>{p.code} · Stok: {p.currentStock}</Text>
                </View>
                <Ionicons name="add-circle" size={24} color={Colors.primaryStart} />
              </TouchableOpacity>
            )}
          />
        </SafeAreaView>
      </Modal>

      {/* Modal Pilih Customer */}
      <Modal visible={showCustomerModal} animationType="slide" onRequestClose={() => setShowCustomerModal(false)}>
        <SafeAreaView style={{ flex: 1, backgroundColor: Colors.background }}>
          <View style={styles.modalHeader}>
            <TouchableOpacity
              onPress={() => { setShowCustomerModal(false); setCustomerSearch(''); }}
              hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
              accessible
              accessibilityRole="button"
              accessibilityLabel="Tutup pilih customer"
            >
              <Ionicons name="close" size={24} color={Colors.textPrimary} />
            </TouchableOpacity>
            <Text style={styles.modalTitle}>Pilih Customer</Text>
            <View style={{ width: 24 }} />
          </View>
          <View style={styles.searchBar}>
            <Ionicons name="search" size={18} color={Colors.textTertiary} />
            <TextInput
              style={styles.searchInput}
              placeholder="Cari nama customer..."
              placeholderTextColor={Colors.textTertiary}
              value={customerSearch}
              onChangeText={setCustomerSearch}
              returnKeyType="search"
              accessibilityLabel="Cari customer"
            />
          </View>
          <FlatList
            style={{ flex: 1 }}
            data={filteredCustomers}
            keyExtractor={(c) => c.id}
            contentContainerStyle={{ paddingBottom: 24 }}
            keyboardShouldPersistTaps="handled"
            ListEmptyComponent={
              <Text style={{ textAlign: 'center', padding: 24, color: Colors.textTertiary }}>Customer tidak ditemukan</Text>
            }
            renderItem={({ item: c }) => (
              <TouchableOpacity
                style={{ padding: 16, borderBottomWidth: 1, borderColor: Colors.border, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}
                onPress={() => { setSelectedCustomerId(c.id); setShowCustomerModal(false); setCustomerSearch(''); }}
                accessible
                accessibilityRole="button"
                accessibilityLabel={`Pilih customer ${c.name}`}
              >
                <View style={{ flex: 1, flexShrink: 1, marginRight: 8 }}>
                  <Text style={{ fontWeight: 'bold', color: Colors.textPrimary }} numberOfLines={2}>{c.name}</Text>
                  <Text style={{ fontSize: FontSize.xs, color: Colors.textTertiary }}>{c.phone || 'No HP kosong'}</Text>
                </View>
                {c.id === selectedCustomerId && <Ionicons name="checkmark-circle" size={22} color={Colors.primaryStart} />}
              </TouchableOpacity>
            )}
          />
        </SafeAreaView>
      </Modal>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: 'transparent' },  // WS-6: tembus ke AppBackground app-wide
  header: { flexDirection: 'row', alignItems: 'center', padding: 16, backgroundColor: Colors.surface, borderBottomWidth: 1, borderColor: Colors.border },
  title: { fontSize: FontSize.lg, fontWeight: 'bold', color: Colors.textPrimary },
  card: { padding: 16, backgroundColor: Colors.surface, borderRadius: 10, borderWidth: 1, borderColor: Colors.border },
  label: { fontWeight: 'bold', fontSize: FontSize.sm, color: Colors.textPrimary, marginBottom: 4 },
  smallLabel: { fontSize: FontSize.xs, color: Colors.textSecondary, marginBottom: 4 },
  input: { backgroundColor: Colors.surfaceLight, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 8, fontSize: FontSize.sm, color: Colors.textPrimary, borderWidth: 1, borderColor: Colors.border },
  addBtn: { flexDirection: 'row', alignItems: 'center', backgroundColor: Colors.primaryStart, paddingHorizontal: 10, paddingVertical: 6, borderRadius: 6, gap: 4 },
  saveBtn: { backgroundColor: Colors.primaryStart, padding: 16, borderRadius: 10 },
  itemCard: { padding: 12, backgroundColor: Colors.surfaceLight, borderRadius: 8, marginBottom: 10, borderWidth: 1, borderColor: Colors.border },
  unitChip: { paddingHorizontal: 12, paddingVertical: 4, borderRadius: 16, borderWidth: 1, borderColor: Colors.border },
  unitChipActive: { backgroundColor: Colors.primaryStart, borderColor: Colors.primaryStart },
  unitChipText: { fontSize: FontSize.xs, color: Colors.textSecondary },
  unitChipTextActive: { color: '#fff', fontWeight: 'bold' },
  methodBtn: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: 8, borderWidth: 1, borderColor: Colors.border },
  methodBtnActive: { backgroundColor: Colors.primaryStart, borderColor: Colors.primaryStart },
  methodBtnText: { fontSize: FontSize.sm, color: Colors.textSecondary },
  methodBtnTextActive: { color: '#fff', fontWeight: 'bold' },
  modalHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', padding: 16, backgroundColor: Colors.surface, borderBottomWidth: 1, borderColor: Colors.border },
  modalTitle: { fontSize: FontSize.md, fontWeight: 'bold', color: Colors.textPrimary },
  searchBar: { flexDirection: 'row', alignItems: 'center', margin: 12, paddingHorizontal: 12, height: 44, borderRadius: 8, borderWidth: 1, borderColor: Colors.border, backgroundColor: Colors.surface, gap: 8 },
  searchInput: { flex: 1, fontSize: FontSize.sm, color: Colors.textPrimary },
});

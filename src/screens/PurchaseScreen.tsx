import React, { useState, useEffect, useCallback } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  FlatList,
  TextInput,
  TouchableOpacity,
  Modal,
  Alert,
  ActivityIndicator,
  RefreshControl,
  KeyboardAvoidingView,
  Platform,
} from 'react-native';
import { useNavigation, useFocusEffect } from '@react-navigation/native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import * as Print from 'expo-print';
import * as Sharing from 'expo-sharing';
import { Colors, Spacing, FontSize, FontWeight, BorderRadius } from '../constants/theme';
import { GlassCard, GradientButton } from '../components/ui';
import { DatePickerInput } from '../components/ui/DatePickerInput';
import { purchaseService } from '../services/purchase.service';
import { masterService } from '../services/master.service';
import { productService } from '../services/product.service';
import { useAuthStore } from '../stores/auth.store';
import { useDebouncedValue } from '../utils/debounce';
import { toLocalDateString } from '../utils/dates';
import { AppToast } from '../utils/toast';
import { getOrCreateIntent, clearIntent, stableFingerprint } from '../utils/intentKey';
import { parseQuantity, parseRupiah } from '../utils/moneyInput';
import { mergeUniqueById } from '../utils/list';
import type { Supplier, Product } from '../types';

interface PurchaseItem {
  id?: string;
  productId: string;
  unitId: string;
  quantity: number;
  unitPrice: number;
  discount: number;
  subtotal: number;
  product: { id: string; code: string; name: string };
  unit: { id: string; name: string };
}

interface PurchaseOrder {
  id: string;
  poNumber: string;
  supplierId: string;
  adminId: string;
  purchaseDate: string;
  totalAmount: number;
  discount: number;
  tax: number;
  grandTotal: number;
  paidAmount: number;
  paymentMethod: string | null;
  notes: string | null;
  status: 'PENDING' | 'RECEIVED' | 'PARTIAL' | 'CANCELLED';
  receivedDate: string | null;
  createdAt: string;
  supplier: {
    id: string;
    code: string;
    name: string;
    phone: string | null;
    address: string | null;
  };
  admin: { id: string; name: string; email: string };
  purchaseItems: PurchaseItem[];
}

export const PurchaseScreen: React.FC = () => {
  const navigation = useNavigation<any>();
  const { isAdmin } = useAuthStore();
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  // UI: gagal muat jangan tampil daftar kosong palsu — tampilkan pesan
  // gagal + tombol "Coba Lagi".
  const [loadError, setLoadError] = useState(false);
  const [purchases, setPurchases] = useState<PurchaseOrder[]>([]);
  const [search, setSearch] = useState('');
  // QA fix m-24: pencarian di-debounce 300ms supaya tidak memanggil API
  // di setiap ketikan.
  const debouncedSearch = useDebouncedValue(search, 300);
  const [statusFilter, setStatusFilter] = useState<string>('');
  // QA fix M-27: pagination PO (sebelumnya hanya 10 PO pertama yang
  // pernah tampil karena tidak ada halaman berikut yang diminta).
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [loadingMore, setLoadingMore] = useState(false);

  // Details Modal
  const [selectedPO, setSelectedPO] = useState<PurchaseOrder | null>(null);
  const [showDetailsModal, setShowDetailsModal] = useState(false);
  const [receivingPO, setReceivingPO] = useState(false);

  // Create PO Modal
  const [showCreateModal, setShowCreateModal] = useState(false);
  // Guard double-submit: ketuk dua kali tombol Simpan PO tidak boleh
  // membuat 2 PO (tombol disabled + loading selama proses simpan).
  const [isCreatingPO, setIsCreatingPO] = useState(false);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [selectedSupplierId, setSelectedSupplierId] = useState('');
  const [purchaseDate, setPurchaseDate] = useState<Date | null>(new Date());
  const [paymentMethod, setPaymentMethod] = useState('CREDIT');
  const [globalDiscount, setGlobalDiscount] = useState('0');
  const [globalTaxPercent, setGlobalTaxPercent] = useState('0');
  const [paidAmount, setPaidAmount] = useState('0');
  const [notes, setNotes] = useState('');

  // Supplier CRUD Modal
  const [showSupplierModal, setShowSupplierModal] = useState(false);
  const [suppId, setSuppId] = useState('');
  const [suppName, setSuppName] = useState('');
  const [suppCode, setSuppCode] = useState('');
  const [suppPhone, setSuppPhone] = useState('');
  const [suppAddress, setSuppAddress] = useState('');
  const [savingSupplier, setSavingSupplier] = useState(false);

  // Add Item Form
  const [products, setProducts] = useState<Product[]>([]);
  const [selectedProduct, setSelectedProduct] = useState<Product | null>(null);
  const selectedProductId = selectedProduct?.id || '';
  const [selectedUnitId, setSelectedUnitId] = useState('');
  const [quantity, setQuantity] = useState('1');

  const [searchProductQuery, setSearchProductQuery] = useState('');
  const [loadingProducts, setLoadingProducts] = useState(false);

  const loadSearchProducts = async (search = '') => {
    setLoadingProducts(true);
    try {
      const res = await productService.getProducts({
        search,
        isActive: true,
        limit: 10,
      });
      if (res.success && res.data?.products) {
        setProducts(res.data.products);
      }
    } catch (e) {
      console.warn('[PURCHASE] Error loading search products:', e);
    } finally {
      setLoadingProducts(false);
    }
  };
  const [purchasePrice, setPurchasePrice] = useState('0');
  // Pesan inline kalau harga beli 0 / negatif / kosong / bukan angka —
  // tampil dekat field, bukan Alert yang menutupi form.
  const [priceError, setPriceError] = useState<string | null>(null);
  const [itemDiscount, setItemDiscount] = useState('0');
  const [poItems, setPoItems] = useState<Array<{
    productId: string;
    productName: string;
    productCode: string;
    unitId: string;
    unitName: string;
    quantity: number;
    unitPrice: number;
    discount: number;
    subtotal: number;
  }>>([]);

  const loadData = useCallback(async (pageNum = 1, resetList = true) => {
    if (pageNum === 1) {
      setLoading(true);
    } else {
      setLoadingMore(true);
    }
    setLoadError(false);
    try {
      const res = await purchaseService.getPurchases({
        search: debouncedSearch || undefined,
        supplierId: undefined,
        status: statusFilter || undefined,
        page: pageNum,
        limit: 10,
      });
      if (res.success && res.data) {
        const list = res.data as PurchaseOrder[];
        if (resetList || pageNum === 1) {
          setPurchases(list);
        } else {
          setPurchases((prev) => mergeUniqueById(prev, list));
        }
        if (res.pagination) {
          setTotalPages(res.pagination.totalPages || 1);
        }
      } else {
        setLoadError(true);
      }
    } catch (e) {
      console.warn('[PURCHASE] Error loading POs:', e);
      setLoadError(true);
    } finally {
      setLoading(false);
      setRefreshing(false);
      setLoadingMore(false);
    }
  }, [debouncedSearch, statusFilter]);

  useFocusEffect(
    useCallback(() => {
      setPage(1);
      loadData(1, true);
    }, [loadData])
  );

  const onRefresh = () => {
    setRefreshing(true);
    setPage(1);
    loadData(1, true);
  };

  const loadMore = () => {
    if (!loadingMore && page < totalPages) {
      const nextPage = page + 1;
      setPage(nextPage);
      loadData(nextPage, false);
    }
  };

  const loadMasterData = async () => {
    try {
      const [suppRes, prodRes] = await Promise.all([
        masterService.getSuppliers(),
        productService.getProducts({ limit: 100, isActive: true }),
      ]);
      if (suppRes.success && suppRes.data?.suppliers) {
        setSuppliers(suppRes.data.suppliers);
      }
      if (prodRes.success && prodRes.data?.products) {
        setProducts(prodRes.data.products);
      }
    } catch (e) {
      console.warn('[PURCHASE] Error loading master data:', e);
    }
  };

  useEffect(() => {
    if (showCreateModal) {
      loadMasterData();
      setSelectedProduct(null);
      setSearchProductQuery('');
    }
  }, [showCreateModal]);

  // Calculations for creating PO
  // Ronde 3 (F-01/M-02 kelas): parse sebagai Rupiah id-ID — "100.000"
  // = Rp 100.000 (bukan Rp 100); ketikan bukan angka dihitung 0, bukan NaN.
  const subtotal = poItems.reduce((sum, item) => sum + item.subtotal, 0);
  const discountAmount = parseRupiah(globalDiscount) ?? 0;
  const afterDiscount = Math.max(0, subtotal - discountAmount);
  const taxPercent = parseQuantity(globalTaxPercent) ?? 0;
  const taxAmount = Math.round((afterDiscount * taxPercent) / 100);
  const grandTotal = afterDiscount + taxAmount;
  const remainingDebt = Math.max(0, grandTotal - (parseRupiah(paidAmount) ?? 0));

  const addItemToPO = () => {
    if (!selectedProductId) {
      AppToast.error('Peringatan', 'Silakan pilih produk terlebih dahulu.');
      return;
    }
    if (!selectedUnitId) {
      AppToast.error('Peringatan', 'Silakan pilih satuan produk.');
      return;
    }
    if (!quantity || quantity.trim() === '') {
      AppToast.error('Peringatan', 'Kuantitas harus lebih dari 0.');
      return;
    }
    // Ronde 3 (M-14): "abc" lolos validasi lama (Number('abc') = NaN,
    // dan NaN <= 0 = false) lalu tersimpan sebagai item NaN. Parse
    // id-ID ("100.000" = 100000); qty pecahan ("1,5") ditolak di bawah.
    const qtyVal = parseQuantity(quantity);
    if (qtyVal === null || qtyVal <= 0) {
      AppToast.error('Peringatan', 'Kuantitas harus angka lebih dari 0.');
      return;
    }
    if (!Number.isInteger(qtyVal)) {
      AppToast.error('Peringatan', 'Kuantitas harus bilangan bulat (mis. 1, bukan 1,5).');
      return;
    }
    // Harga beli wajib lebih dari 0 — pesan inline dekat field, bukan
    // Alert, supaya form tetap terlihat dan bisa langsung diperbaiki.
    const priceNum = parseRupiah(purchasePrice);
    if (!purchasePrice || purchasePrice.trim() === '' || priceNum === null || priceNum <= 0) {
      setPriceError('Harga beli harus lebih dari 0 (Rp).');
      return;
    }
    setPriceError(null);

    const product = selectedProduct;
    if (!product) return;

    const unit = product.productUnits?.find((pu) => pu.unitId === selectedUnitId);
    if (!unit) {
      AppToast.error('Gagal', 'Satuan produk tidak ditemukan atau produk ini belum diatur satuannya.');
      return;
    }

    const priceVal = priceNum;
    // QA fix M-40 (lanjutan): diskon baris tidak boleh melebihi nilai baris.
    const discVal = Math.max(0, Math.min(parseRupiah(itemDiscount) ?? 0, qtyVal * priceVal));
    const itemSubtotal = qtyVal * priceVal - discVal;

    const existingIndex = poItems.findIndex(
      (item) => item.productId === selectedProductId && item.unitId === selectedUnitId
    );

    if (existingIndex >= 0) {
      // QA fix M-40: sebelumnya baris kedua menghilangkan diskonnya sendiri
      // (hanya diskon lama yang dipakai) DAN mengubah harga baris pertama
      // ke harga input terbaru. Sekarang: harga baris pertama dipertahankan,
      // diskon kedua DITAMBAHKAN ke diskon yang sudah ada, lalu subtotal
      // dihitung ulang dari harga & diskon hasil gabungan (tidak negatif).
      const updated = [...poItems];
      const existing = updated[existingIndex];
      const newQty = existing.quantity + qtyVal;
      const newDiscount = Math.min(existing.discount + discVal, newQty * existing.unitPrice);
      updated[existingIndex] = {
        ...existing,
        quantity: newQty,
        discount: newDiscount,
        subtotal: newQty * existing.unitPrice - newDiscount,
      };
      setPoItems(updated);
    } else {
      setPoItems([
        ...poItems,
        {
          productId: selectedProductId,
          productName: product.name,
          productCode: product.code,
          unitId: selectedUnitId,
          unitName: unit.unit?.name || 'Unit',
          quantity: qtyVal,
          unitPrice: priceVal,
          discount: discVal,
          subtotal: itemSubtotal,
        },
      ]);
    }

    // Reset item form
    setSelectedProduct(null);
    setSelectedUnitId('');
    setQuantity('1');
    setPurchasePrice('0');
    setPriceError(null);
    setItemDiscount('0');
    setSearchProductQuery('');
  };

  const handleCreatePO = async () => {
    // Guard double-submit: abaikan ketukan kedua selama simpan berjalan.
    if (isCreatingPO) return;
    if (!selectedSupplierId) {
      AppToast.error('Peringatan', 'Silakan pilih supplier terlebih dahulu.');
      return;
    }
    if (poItems.length === 0) {
      AppToast.error('Peringatan', 'Masukkan minimal 1 produk barang pesanan.');
      return;
    }
    // Ronde 3 (F-20): PO tidak boleh bertanggal masa depan.
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const poDate = purchaseDate || new Date();
    if (poDate > today) {
      AppToast.error('Peringatan', 'Tanggal PO tidak boleh di masa depan.');
      return;
    }

    setIsCreatingPO(true);
    try {
      const payloadCore = {
        supplierId: selectedSupplierId,
        purchaseDate: purchaseDate ? toLocalDateString(purchaseDate) : toLocalDateString(new Date()),
        discount: discountAmount,
        tax: taxAmount,
        paidAmount: parseRupiah(paidAmount) ?? 0,
        paymentMethod: paymentMethod || undefined,
        notes: notes || undefined,
        items: poItems.map((item) => ({
          productId: item.productId,
          unitId: item.unitId,
          quantity: item.quantity,
          unitPrice: item.unitPrice,
          discount: item.discount,
          subtotal: item.subtotal,
        })),
      };
      // Ronde 3 (M-08): kunci niat dipersist + fingerprint isi; server
      // web MENEGAKKAN dedupe /api/purchases (bot-idempotency), jadi
      // retry sesudah timeout me-replay, bukan membuat PO kedua.
      const intent = await getOrCreateIntent('purchase', stableFingerprint(payloadCore));
      const payload = { ...payloadCore, idempotencyKey: intent.key };

      const res = await purchaseService.createPurchase(payload);
      if (res.success) {
        await clearIntent('purchase');
        AppToast.success('Sukses', res.message || 'Purchase Order berhasil dibuat!');
        setShowCreateModal(false);
        // Reset form PO lengkap — semua field kembali kosong/default,
        // termasuk daftar item dan form tambah barang.
        setSelectedSupplierId('');
        setPurchaseDate(new Date());
        setPaymentMethod('CREDIT');
        setPoItems([]);
        setGlobalDiscount('0');
        setGlobalTaxPercent('0');
        setPaidAmount('0');
        setNotes('');
        setSelectedProduct(null);
        setSelectedUnitId('');
        setQuantity('1');
        setPurchasePrice('0');
        setPriceError(null);
        setItemDiscount('0');
        setSearchProductQuery('');
        loadData();
      } else {
        AppToast.error('Gagal', res.error || 'Gagal membuat Purchase Order.');
      }
    } catch (e) {
      AppToast.error('Error', 'Terjadi kesalahan sistem.');
    } finally {
      setIsCreatingPO(false);
    }
  };

  const handleReceivePO = (id: string) => {
    Alert.alert(
      'Terima Barang',
      'Apakah Anda yakin barang dari Purchase Order ini sudah diterima dan masuk ke gudang? Stok barang akan bertambah secara otomatis.',
      [
        { text: 'Batal', style: 'cancel' },
        {
          text: 'Terima Barang',
          onPress: async () => {
            setReceivingPO(true);
            try {
              const res = await purchaseService.receivePurchase(id, new Date().toISOString());
              if (res.success) {
                AppToast.success('Sukses', res.message || 'Barang berhasil masuk gudang!');
                setShowDetailsModal(false);
                setSelectedPO(null);
                loadData();
              } else {
                AppToast.error('Gagal', res.error || 'Gagal memproses penerimaan barang.');
              }
            } catch (e) {
              AppToast.error('Error', 'Terjadi kesalahan sistem.');
            } finally {
              setReceivingPO(false);
            }
          },
        },
      ]
    );
  };

  const handleDeletePO = (id: string) => {
    Alert.alert(
      'Hapus Purchase Order',
      'Apakah Anda yakin ingin menghapus PO ini? Hubungan utang supplier terkait juga akan ikut dihapus.',
      [
        { text: 'Batal', style: 'cancel' },
        {
          text: 'Hapus',
          style: 'destructive',
          onPress: async () => {
            const res = await purchaseService.deletePurchase(id);
            if (res.success) {
              AppToast.success('Sukses', 'Purchase Order berhasil dihapus.');
              setShowDetailsModal(false);
              setSelectedPO(null);
              loadData();
            } else {
              AppToast.error('Gagal', res.error || 'Gagal menghapus PO.');
            }
          },
        },
      ]
    );
  };

  // WS-1 (paket ke-5): reset form supplier lalu buka modal Kelola Supplier.
  const openSupplierModal = () => {
    setSuppId('');
    setSuppName('');
    setSuppCode('');
    setSuppPhone('');
    setSuppAddress('');
    setShowSupplierModal(true);
  };

  // WS-1 (paket ke-5): isi form dari supplier yang dipilih, untuk diubah.
  const handleEditSupplier = (supp: Supplier) => {
    setSuppId(supp.id);
    setSuppName(supp.name);
    setSuppCode(supp.code);
    setSuppPhone(supp.phone || '');
    setSuppAddress(supp.address || '');
  };

  const handleSaveSupplier = async () => {
    // Ronde 3 (M-12): guard di fungsi, bukan hanya prop disabled —
    // dua ketukan cepat sebelum re-render tidak boleh menjalankan
    // handler 2x (bisa bikin data master ganda).
    if (savingSupplier) return;
    // WS-1 (paket ke-5): validasi disamakan dengan backend — skema server
    // (supplierServerSchema) mewajibkan nama + telepon; kode dibuat otomatis
    // server (SUP-xxx) bila dikosongkan. Validasi lama (nama + kode) salah
    // arah: kode tidak wajib, telepon yang wajib — tanpa telepon, server
    // menolak dengan error zod yang sulit dibaca.
    const name = suppName.trim();
    const phone = suppPhone.trim();
    if (!name || !phone) {
      AppToast.error('Gagal', 'Nama dan Nomor Telepon wajib diisi.');
      return;
    }
    setSavingSupplier(true);
    try {
      const payload = {
        name,
        code: suppCode.trim() || undefined,
        phone,
        address: suppAddress.trim() || undefined,
      };

      let res;
      const isCreate = !suppId;
      if (suppId) {
        res = await masterService.updateSupplier(suppId, payload);
      } else {
        res = await masterService.createSupplier(payload);
      }

      if (res.success) {
        AppToast.success('Sukses', suppId ? 'Supplier diperbarui' : 'Supplier berhasil ditambahkan');
        setSuppId('');
        setSuppName('');
        setSuppCode('');
        setSuppPhone('');
        setSuppAddress('');
        await loadMasterData(); // Refresh supplier list
        // WS-1 (paket ke-5): supplier baru langsung terpilih di form PO.
        if (isCreate && res.data?.id) {
          setSelectedSupplierId(res.data.id);
        }
        setShowSupplierModal(false);
      } else {
        AppToast.error('Gagal', res.error || 'Gagal menyimpan supplier');
      }
    } catch (e) {
      AppToast.error('Error', 'Terjadi kesalahan sistem');
    } finally {
      setSavingSupplier(false);
    }
  };

  const handleDeleteSupplier = (id: string) => {
    Alert.alert(
      'Hapus Supplier',
      'Yakin ingin menghapus supplier ini? Tidak bisa dihapus jika ada transaksi PO yang terhubung.',
      [
        { text: 'Batal', style: 'cancel' },
        {
          text: 'Hapus',
          style: 'destructive',
          onPress: async () => {
            const res = await masterService.deleteSupplier(id);
            if (res.success) {
              AppToast.success('Sukses', 'Supplier dihapus');
              if (selectedSupplierId === id) setSelectedSupplierId('');
              loadMasterData();
            } else {
              AppToast.error('Gagal', res.error || 'Gagal menghapus supplier');
            }
          }
        }
      ]
    );
  };

  // Tanggal WITA + guard tanggal invalid: data rusak tidak boleh tampil
  // "Invalid Date" di tabel maupun detail.
  const formatWitaDateShort = (value: string | null | undefined) => {
    if (!value) return '-';
    const d = new Date(value);
    if (isNaN(d.getTime())) return '-';
    try {
      return d.toLocaleDateString('id-ID', {
        timeZone: 'Asia/Makassar',
        day: '2-digit',
        month: '2-digit',
        year: '2-digit',
      });
    } catch {
      return '-';
    }
  };

  const formatWitaDateLong = (value: string | null | undefined) => {
    if (!value) return '-';
    const d = new Date(value);
    if (isNaN(d.getTime())) return '-';
    try {
      return d.toLocaleDateString('id-ID', {
        timeZone: 'Asia/Makassar',
        day: '2-digit',
        month: 'long',
        year: 'numeric',
      });
    } catch {
      return '-';
    }
  };

  const getStatusColor = (status: string) => {
    switch (status) {
      case 'PENDING':
        return Colors.warning;
      case 'RECEIVED':
        return Colors.success;
      case 'PARTIAL':
        return Colors.info;
      case 'CANCELLED':
        return Colors.error;
      default:
        return Colors.textTertiary;
    }
  };

  const renderPOItem = ({ item, index }: { item: PurchaseOrder; index: number }) => {
    const statusColor = getStatusColor(item.status);
    const isEven = index % 2 === 0;
    
    return (
      <TouchableOpacity
        onPress={() => {
          setSelectedPO(item);
          setShowDetailsModal(true);
        }}
        style={[styles.tableRow, isEven && styles.tableRowEven]}
      >
        <Text style={[styles.tableCell, { flex: 1.1 }]} numberOfLines={1}>
          {formatWitaDateShort(item.purchaseDate)}
        </Text>
        <Text style={[styles.tableCell, { flex: 1.9, fontWeight: 'bold' }]} numberOfLines={1}>
          {item.poNumber}
        </Text>
        <Text style={[styles.tableCell, { flex: 2.4 }]} numberOfLines={1}>
          {item.supplier.name}
        </Text>
        <Text style={[styles.tableCell, { flex: 2.3, textAlign: 'right' }]} numberOfLines={1}>
          {item.grandTotal.toLocaleString('id-ID')}
        </Text>
        <View style={{ flex: 1.7, alignItems: 'center', justifyContent: 'center' }}>
          <View style={[styles.statusBadgeSm, { backgroundColor: statusColor + '20' }]}>
            <Text style={[styles.statusTextSm, { color: statusColor }]} numberOfLines={1} adjustsFontSizeToFit>
              {item.status}
            </Text>
          </View>
        </View>
      </TouchableOpacity>
    );
  };

  const activeProduct = selectedProduct;

  // Ada filter aktif? Dipakai teks kosong yang jujur (bukan "tidak ada
  // data" padahal hanya filter yang tidak cocok).
  const hasActiveFilter = search !== '' || statusFilter !== '';

  return (
    <SafeAreaView style={styles.container}>
      {/* Header */}
      <View style={styles.header}>
        <TouchableOpacity
          onPress={() => navigation.goBack()}
          style={styles.backBtn}
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          accessible
          accessibilityRole="button"
          accessibilityLabel="Kembali"
        >
          <Ionicons name="arrow-back" size={24} color={Colors.textPrimary} />
        </TouchableOpacity>
        <Text style={styles.headerTitle} numberOfLines={1}>MANAJEMEN PO BARANG</Text>
        {/* QA fix M-39: tombol Buat PO hanya untuk ADMIN/SUPER_ADMIN —
            backend selalu menolak (403) kalau kasir yang membuat PO. */}
        {isAdmin() ? (
          <TouchableOpacity
            onPress={() => setShowCreateModal(true)}
            style={styles.addBtn}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            accessible
            accessibilityRole="button"
            accessibilityLabel="Buat PO baru"
          >
            <Ionicons name="add" size={24} color={Colors.primaryStart} />
          </TouchableOpacity>
        ) : (
          <View style={{ width: 24 }} />
        )}
      </View>

      {/* Filter & Search */}
      <View style={styles.filterSection}>
        <View style={styles.searchWrapper}>
          <Ionicons name="search-outline" size={18} color={Colors.textTertiary} />
          <TextInput
            style={styles.searchInput}
            placeholder="Cari No. PO, Supplier..."
            placeholderTextColor={Colors.textTertiary}
            value={search}
            onChangeText={(text) => {
              setSearch(text);
            }}
            onSubmitEditing={() => loadData(1, true)}
            returnKeyType="search"
            accessible
            accessibilityLabel="Cari nomor PO atau supplier"
          />
        </View>

        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.statusFilters}>
          <TouchableOpacity
            style={[styles.filterBadge, statusFilter === '' && styles.filterBadgeActive]}
            onPress={() => setStatusFilter('')}
          >
            <Text style={[styles.filterText, statusFilter === '' && styles.filterTextActive]}>Semua</Text>
          </TouchableOpacity>
          {['PENDING', 'RECEIVED', 'PARTIAL', 'CANCELLED'].map((st) => (
            <TouchableOpacity
              key={st}
              style={[styles.filterBadge, statusFilter === st && styles.filterBadgeActive]}
              onPress={() => setStatusFilter(st)}
            >
              <Text style={[styles.filterText, statusFilter === st && styles.filterTextActive]}>{st}</Text>
            </TouchableOpacity>
          ))}
        </ScrollView>
      </View>

      {/* List */}
      {loading ? (
        <View style={styles.loadingContainer}>
          <ActivityIndicator size="large" color={Colors.primaryStart} />
        </View>
      ) : loadError && purchases.length === 0 ? (
        <View style={styles.emptyContainer}>
          <Ionicons name="cloud-offline-outline" size={48} color={Colors.textTertiary} />
          <Text style={styles.emptyTitle}>Gagal memuat Purchase Order</Text>
          <Text style={styles.emptyDesc}>Periksa koneksi internet, lalu coba lagi.</Text>
          <GradientButton
            title="Coba Lagi"
            onPress={() => loadData(1, true)}
            size="sm"
            style={{ marginTop: Spacing.sm }}
          />
        </View>
      ) : (
        <View style={styles.tableContainer}>
          {/* Header Tabel */}
          <View style={styles.tableHeader}>
            <Text style={[styles.tableHeaderText, { flex: 1.1 }]} numberOfLines={1}>Tgl</Text>
            <Text style={[styles.tableHeaderText, { flex: 1.9 }]} numberOfLines={1}>No. PO</Text>
            <Text style={[styles.tableHeaderText, { flex: 2.4 }]} numberOfLines={1}>Supplier</Text>
            <Text style={[styles.tableHeaderText, { flex: 2.3, textAlign: 'right' }]} numberOfLines={1}>Total (Rp)</Text>
            <Text style={[styles.tableHeaderText, { flex: 1.7, textAlign: 'center' }]} numberOfLines={1}>Status</Text>
          </View>

          <FlatList
            data={purchases}
            keyExtractor={(item) => item.id}
            renderItem={renderPOItem}
            contentContainerStyle={styles.listContent}
            refreshControl={
              <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={Colors.primaryStart} />
            }
            onEndReached={loadMore}
            onEndReachedThreshold={0.3}
            ListFooterComponent={
              loadingMore ? (
                <ActivityIndicator size="small" color={Colors.primaryStart} style={{ padding: 16 }} />
              ) : null
            }

            // Optimasi FlatList
            removeClippedSubviews={true}
            initialNumToRender={10}
            maxToRenderPerBatch={5}
            windowSize={5}

            ListEmptyComponent={
              <View style={styles.emptyContainer}>
                <Ionicons name="receipt-outline" size={48} color={Colors.textTertiary} />
                <Text style={styles.emptyTitle}>
                  {hasActiveFilter ? 'PO tidak ditemukan' : 'Belum ada Purchase Order'}
                </Text>
                <Text style={styles.emptyDesc}>
                  {hasActiveFilter
                    ? 'Coba kata kunci atau filter status lain.'
                    : 'Purchase Order yang dibuat akan tampil di sini.'}
                </Text>
              </View>
            }
          />
        </View>
      )}

      {/* ─── PO DETAILS MODAL ─── */}
      <Modal visible={showDetailsModal} animationType="slide" onRequestClose={() => setShowDetailsModal(false)}>
        {selectedPO && (
          <SafeAreaView style={styles.modalContainer}>
            <View style={styles.modalHeader}>
              <TouchableOpacity
                onPress={() => setShowDetailsModal(false)}
                style={styles.backBtn}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                accessible
                accessibilityRole="button"
                accessibilityLabel="Kembali"
              >
                <Ionicons name="arrow-back" size={24} color={Colors.textPrimary} />
              </TouchableOpacity>
              <Text style={styles.modalHeaderTitle} numberOfLines={1}>Detail Purchase Order</Text>
              {selectedPO.status === 'PENDING' && isAdmin() ? (
                <TouchableOpacity
                  onPress={() => handleDeletePO(selectedPO.id)}
                  style={styles.deleteBtn}
                  hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                  accessible
                  accessibilityRole="button"
                  accessibilityLabel="Hapus Purchase Order"
                >
                  <Ionicons name="trash-outline" size={20} color={Colors.error} />
                </TouchableOpacity>
              ) : (
                <View style={{ width: 24 }} />
              )}
            </View>

            <ScrollView keyboardShouldPersistTaps="handled" style={styles.modalScroll} contentContainerStyle={styles.modalContent}>
              <GlassCard padding={16} style={styles.detailsCard}>
                <View style={styles.rowBetween}>
                  <Text style={styles.detailsPoNum} numberOfLines={1}>{selectedPO.poNumber}</Text>
                  <View style={[styles.statusBadge, { backgroundColor: getStatusColor(selectedPO.status) + '15', borderColor: getStatusColor(selectedPO.status) }]}>
                    <Text style={[styles.statusText, { color: getStatusColor(selectedPO.status) }]}>{selectedPO.status}</Text>
                  </View>
                </View>

                <View style={styles.divider} />

                <Text style={styles.detailsLabel}>SUPPLIER</Text>
                <Text style={styles.detailsVal} numberOfLines={1}>{selectedPO.supplier.name}</Text>
                {selectedPO.supplier.phone && <Text style={styles.detailsSubVal} numberOfLines={1}>Telp: {selectedPO.supplier.phone}</Text>}
                {selectedPO.supplier.address && <Text style={styles.detailsSubVal} numberOfLines={2}>Alamat: {selectedPO.supplier.address}</Text>}

                <View style={styles.divider} />

                <View style={styles.rowBetween}>
                  <View style={{ flexShrink: 1 }}>
                    <Text style={styles.detailsLabel}>TANGGAL PO</Text>
                    <Text style={styles.detailsVal}>
                      {formatWitaDateLong(selectedPO.purchaseDate)}
                    </Text>
                  </View>
                  <View style={{ alignItems: 'flex-end', flexShrink: 1 }}>
                    <Text style={styles.detailsLabel}>ADMIN PEMBUAT</Text>
                    <Text style={styles.detailsVal} numberOfLines={1}>{selectedPO.admin.name}</Text>
                  </View>
                </View>

                {selectedPO.notes && (
                  <>
                    <View style={styles.divider} />
                    <Text style={styles.detailsLabel}>CATATAN</Text>
                    <Text style={[styles.detailsVal, { fontStyle: 'italic' }]}>"{selectedPO.notes}"</Text>
                  </>
                )}
              </GlassCard>

              {/* Items Card */}
              <Text style={styles.modalSectionTitle}>Daftar Barang Pesanan</Text>
              <GlassCard padding={16} style={styles.detailsCard}>
                {selectedPO.purchaseItems.map((item, index) => (
                  <View key={item.id || index}>
                    {index > 0 && <View style={styles.divider} />}
                    <View style={styles.rowBetween}>
                      <View style={{ flex: 1.2 }}>
                        <Text style={styles.itemName} numberOfLines={1}>{item.product.name}</Text>
                        <Text style={styles.itemCode} numberOfLines={1}>{item.product.code} • {item.unit?.name}</Text>
                      </View>
                      <View style={{ alignItems: 'flex-end', flex: 1 }}>
                        <Text style={styles.itemQty}>{item.quantity} {item.unit?.name}</Text>
                        <Text style={styles.itemPrice}>@Rp {item.unitPrice.toLocaleString('id-ID')}</Text>
                        <Text style={styles.itemSub}>Sub: Rp {item.subtotal.toLocaleString('id-ID')}</Text>
                      </View>
                    </View>
                  </View>
                ))}
              </GlassCard>

              {/* Financial Totals Card */}
              <GlassCard padding={16} style={styles.detailsCard}>
                <View style={styles.rowBetween}>
                  <Text style={styles.totalRowLabel}>Total Sebelum Diskon</Text>
                  <Text style={styles.totalRowVal}>Rp {selectedPO.totalAmount.toLocaleString('id-ID')}</Text>
                </View>
                <View style={[styles.rowBetween, { marginTop: 8 }]}>
                  <Text style={[styles.totalRowLabel, { color: Colors.error }]}>Diskon PO</Text>
                  <Text style={[styles.totalRowVal, { color: Colors.error }]}>-Rp {selectedPO.discount.toLocaleString('id-ID')}</Text>
                </View>
                <View style={[styles.rowBetween, { marginTop: 8 }]}>
                  <Text style={styles.totalRowLabel}>Pajak</Text>
                  <Text style={styles.totalRowVal}>Rp {selectedPO.tax.toLocaleString('id-ID')}</Text>
                </View>
                <View style={[styles.divider, { marginVertical: Spacing.sm }]} />
                <View style={styles.rowBetween}>
                  <Text style={[styles.totalRowLabel, { fontWeight: 'bold', fontSize: FontSize.md }]}>GRAND TOTAL PO</Text>
                  <Text style={[styles.totalRowVal, { fontWeight: 'bold', fontSize: FontSize.md, color: Colors.primaryStart }]}>
                    Rp {selectedPO.grandTotal.toLocaleString('id-ID')}
                  </Text>
                </View>
                <View style={[styles.rowBetween, { marginTop: 8 }]}>
                  <Text style={styles.totalRowLabel}>Jumlah Dibayar</Text>
                  <Text style={styles.totalRowVal}>Rp {selectedPO.paidAmount.toLocaleString('id-ID')}</Text>
                </View>
                <View style={[styles.rowBetween, { marginTop: 8 }]}>
                  <Text style={[styles.totalRowLabel, { color: Colors.warning, fontWeight: 'semibold' }]}>Kekurangan (Hutang)</Text>
                  <Text style={[styles.totalRowVal, { color: Colors.warning, fontWeight: 'bold' }]}>
                    Rp {(selectedPO.grandTotal - selectedPO.paidAmount).toLocaleString('id-ID')}
                  </Text>
                </View>
              </GlassCard>

              {/* Action Buttons */}
              <View style={{ gap: Spacing.md, marginTop: Spacing.md, marginBottom: Spacing['3xl'] }}>
                {/* QA fix M-39: konfirmasi penerimaan juga hanya admin. */}
                {selectedPO.status === 'PENDING' && isAdmin() && (
                  <GradientButton
                    title={receivingPO ? 'Memproses...' : 'Konfirmasi Penerimaan Barang'}
                    onPress={() => handleReceivePO(selectedPO.id)}
                    variant="success"
                    fullWidth
                    loading={receivingPO}
                    icon={<Ionicons name="checkbox-outline" size={20} color="#FFFFFF" />}
                  />
                )}
                <GradientButton
                  title="Tutup Detail"
                  onPress={() => setShowDetailsModal(false)}
                  variant="outline"
                  fullWidth
                />
              </View>
            </ScrollView>
          </SafeAreaView>
        )}
      </Modal>

      {/* ─── CREATE PO MODAL ─── */}
      <Modal visible={showCreateModal} animationType="slide" onRequestClose={() => setShowCreateModal(false)}>
        <SafeAreaView style={styles.modalContainer}>
          <View style={styles.modalHeader}>
            <TouchableOpacity
              onPress={() => setShowCreateModal(false)}
              style={styles.backBtn}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              accessible
              accessibilityRole="button"
              accessibilityLabel="Kembali"
            >
              <Ionicons name="arrow-back" size={24} color={Colors.textPrimary} />
            </TouchableOpacity>
            <Text style={styles.modalHeaderTitle} numberOfLines={1}>Buat PO Barang Baru</Text>
            <View style={{ width: 24 }} />
          </View>

          <KeyboardAvoidingView
            behavior={Platform.OS === 'ios' ? 'padding' : undefined}
            style={{ flex: 1 }}
          >
          <ScrollView keyboardShouldPersistTaps="handled" style={styles.modalScroll} contentContainerStyle={styles.modalContent}>
            <GlassCard padding={16} style={styles.createCard}>
              <Text style={styles.formGroupTitle}>Informasi PO</Text>

              {/* Supplier Selector */}
              <View style={styles.inputGroup}>
                <View style={styles.rowBetween}>
                  <Text style={styles.inputLabel}>Pilih Supplier *</Text>
                  <TouchableOpacity onPress={openSupplierModal}>
                    <Text style={{ fontSize: FontSize.xs, color: Colors.primaryStart, fontWeight: 'bold' }}>+ Kelola Supplier</Text>
                  </TouchableOpacity>
                </View>
                <View style={styles.pickerContainer}>
                  <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.pickerScroll}>
                    {suppliers.map((supp) => (
                      <TouchableOpacity
                        key={supp.id}
                        style={[styles.pickerOption, selectedSupplierId === supp.id && styles.pickerOptionActive]}
                        onPress={() => setSelectedSupplierId(supp.id)}
                      >
                        <Text style={[styles.pickerOptionText, selectedSupplierId === supp.id && styles.pickerOptionTextActive]}>
                          {supp.name}
                        </Text>
                      </TouchableOpacity>
                    ))}
                  </ScrollView>
                </View>
              </View>

              {/* Date */}
              <View style={styles.inputGroup}>
                <Text style={styles.inputLabel}>Tanggal PO *</Text>
                <DatePickerInput
                  value={purchaseDate}
                  onChange={setPurchaseDate}
                  placeholder="Pilih Tanggal PO"
                  iconSize={20}
                  style={{height: 48, paddingHorizontal: 12}}
                  // Ronde 3 (F-20): PO tidak boleh bertanggal masa depan.
                  maxDate={new Date()}
                />
              </View>

              {/* Payment Method */}
              <View style={styles.inputGroup}>
                <Text style={styles.inputLabel}>Metode Pembayaran *</Text>
                <View style={styles.pickerContainer}>
                  <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.pickerScroll}>
                    {['CREDIT', 'CASH', 'TRANSFER'].map((method) => (
                      <TouchableOpacity
                        key={method}
                        style={[styles.pickerOption, paymentMethod === method && styles.pickerOptionActive]}
                        onPress={() => setPaymentMethod(method)}
                      >
                        <Text style={[styles.pickerOptionText, paymentMethod === method && styles.pickerOptionTextActive]}>
                          {method === 'CREDIT' ? 'Hutang / Tempo' : method}
                        </Text>
                      </TouchableOpacity>
                    ))}
                  </ScrollView>
                </View>
              </View>

              {/* Notes */}
              <View style={styles.inputGroup}>
                <Text style={styles.inputLabel}>Catatan PO</Text>
                <TextInput
                  style={[styles.textInput, { height: 60, textAlignVertical: 'top', paddingTop: 8 }]}
                  value={notes}
                  onChangeText={setNotes}
                  placeholder="Keterangan PO barang dsb."
                  placeholderTextColor={Colors.textTertiary}
                  multiline
                  returnKeyType="done"
                  accessible
                  accessibilityLabel="Catatan PO"
                />
              </View>
            </GlassCard>

            {/* ADD PRODUCTS TO PO */}
            <Text style={styles.modalSectionTitle}>Tambah Barang Ke PO</Text>
            
            <GlassCard padding={16} style={styles.createCard}>
              <View style={styles.inputGroup}>
                <Text style={styles.inputLabel}>Cari Produk *</Text>
                <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                  <TextInput
                    style={[styles.textInput, { flex: 1 }]}
                    placeholder="Ketik nama atau kode produk..."
                    placeholderTextColor={Colors.textTertiary}
                    value={searchProductQuery}
                    onChangeText={(text) => {
                      setSearchProductQuery(text);
                      if (text.length > 1) {
                        loadSearchProducts(text);
                      }
                    }}
                    returnKeyType="search"
                    accessible
                    accessibilityLabel="Cari produk"
                  />
                  {searchProductQuery.length > 0 && (
                    <TouchableOpacity
                      onPress={() => {
                        setSearchProductQuery('');
                        setSelectedProduct(null);
                        setProducts([]);
                      }}
                      style={{ position: 'absolute', right: 12 }}
                      hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                      accessible
                      accessibilityRole="button"
                      accessibilityLabel="Hapus pencarian produk"
                    >
                      <Ionicons name="close-circle" size={20} color={Colors.textTertiary} />
                    </TouchableOpacity>
                  )}
                </View>

                {/* Dropdown list for products search */}
                {loadingProducts ? (
                  <ActivityIndicator size="small" color={Colors.primaryStart} style={{ marginVertical: 8 }} />
                ) : products.length > 0 && !selectedProduct ? (
                  <View style={{
                    backgroundColor: Colors.surface,
                    borderWidth: 1,
                    borderColor: Colors.border,
                    borderRadius: BorderRadius.md,
                    maxHeight: 180,
                    overflow: 'hidden',
                    marginTop: 4,
                  }}>
                    <ScrollView nestedScrollEnabled keyboardShouldPersistTaps="handled">
                      {products.map((p) => (
                        <TouchableOpacity
                          key={p.id}
                          style={{
                            padding: Spacing.md,
                            borderBottomWidth: 1,
                            borderColor: Colors.borderLight,
                          }}
                          onPress={() => {
                            setSelectedProduct(p);
                            setSelectedUnitId(p.productUnits?.[0]?.unitId || '');
                            setSearchProductQuery(p.name);
                            setProducts([]);
                          }}
                        >
                          <Text style={{ fontSize: FontSize.sm, fontWeight: FontWeight.bold, color: Colors.textPrimary }} numberOfLines={1}>{p.name}</Text>
                          <Text style={{ fontSize: FontSize.xs, color: Colors.textTertiary, marginTop: 2 }} numberOfLines={1}>{p.code} (Stok: {p.currentStock})</Text>
                        </TouchableOpacity>
                      ))}
                    </ScrollView>
                  </View>
                ) : null}

                {/* Selected Product info card */}
                {selectedProduct && (
                  <GlassCard padding={12} style={{ marginTop: 4 }} tinted>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: Spacing.md }}>
                      <Ionicons name="cube-outline" size={20} color={Colors.primaryStart} />
                      <View>
                        <Text style={{ fontSize: FontSize.sm, fontWeight: FontWeight.bold, color: Colors.textPrimary }} numberOfLines={1}>{selectedProduct.name}</Text>
                        <Text style={{ fontSize: FontSize.xs, color: Colors.textSecondary }} numberOfLines={1}>Stok Tercatat: {selectedProduct.currentStock} unit</Text>
                      </View>
                    </View>
                  </GlassCard>
                )}
              </View>

              {activeProduct && (
                <View style={styles.inputGroup}>
                  <Text style={styles.inputLabel}>Pilih Satuan</Text>
                  <View style={styles.pickerContainer}>
                    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.pickerScroll}>
                      {activeProduct.productUnits?.map((pu) => (
                        <TouchableOpacity
                          key={pu.id}
                          style={[styles.pickerOption, selectedUnitId === pu.unitId && styles.pickerOptionActive]}
                          onPress={() => setSelectedUnitId(pu.unitId)}
                        >
                          <Text style={[styles.pickerOptionText, selectedUnitId === pu.unitId && styles.pickerOptionTextActive]}>
                            {pu.unit?.name}
                          </Text>
                        </TouchableOpacity>
                      ))}
                    </ScrollView>
                  </View>
                </View>
              )}

              <View style={styles.rowBetween}>
                <View style={{ flex: 1, marginRight: Spacing.sm }}>
                  <Text style={styles.inputLabel}>Kuantitas</Text>
                  <TextInput
                    style={styles.textInput}
                    value={quantity}
                    onChangeText={setQuantity}
                    keyboardType="numeric"
                    returnKeyType="next"
                    accessible
                    accessibilityLabel="Kuantitas"
                  />
                </View>
                <View style={{ flex: 1.5, marginRight: Spacing.sm }}>
                  <Text style={styles.inputLabel}>Harga Beli (Rp)</Text>
                  <TextInput
                    style={[styles.textInput, priceError ? styles.inputError : null]}
                    value={purchasePrice}
                    onChangeText={(text) => {
                      setPurchasePrice(text);
                      if (priceError && Number(text) > 0) setPriceError(null);
                    }}
                    keyboardType="numeric"
                    returnKeyType="next"
                    accessible
                    accessibilityLabel="Harga beli dalam Rupiah"
                  />
                  {priceError ? <Text style={styles.fieldError}>{priceError}</Text> : null}
                </View>
              </View>

              <View style={[styles.rowBetween, { marginTop: Spacing.md }]}>
                <View style={{ flex: 1, marginRight: Spacing.sm }}>
                  <Text style={styles.inputLabel}>Diskon Item (Rp)</Text>
                  <TextInput
                    style={styles.textInput}
                    value={itemDiscount}
                    onChangeText={setItemDiscount}
                    keyboardType="numeric"
                    returnKeyType="done"
                    accessible
                    accessibilityLabel="Diskon item dalam Rupiah"
                  />
                </View>
                <GradientButton
                  title="Tambah"
                  onPress={addItemToPO}
                  variant="primary"
                  style={{ marginTop: 22, height: 46 }}
                />
              </View>
            </GlassCard>

            {/* List Item yang Sudah Ditambahkan */}
            <GlassCard padding={16} style={{ ...styles.createCard, marginTop: Spacing.md }}>
              <Text style={styles.formGroupTitle}>Daftar Barang Ditambahkan ({poItems.length})</Text>
              
              {poItems.length === 0 ? (
                <Text style={styles.emptyItemsText}>Belum ada barang dimasukkan.</Text>
              ) : (
                poItems.map((item, index) => (
                  <View key={`${item.productId}-${item.unitId}`}>
                    {index > 0 && <View style={styles.divider} />}
                    <View style={styles.rowBetween}>
                      <View style={{ flex: 1.2 }}>
                        <Text style={styles.itemName} numberOfLines={1}>{item.productName}</Text>
                        <Text style={styles.itemCode} numberOfLines={1}>{item.productCode} • {item.unitName}</Text>
                      </View>
                      <View style={{ alignItems: 'flex-end', flex: 1, marginRight: Spacing.sm }}>
                        <Text style={styles.itemQty} numberOfLines={1}>{item.quantity} {item.unitName}</Text>
                        <Text style={styles.itemPrice} numberOfLines={1}>@Rp {item.unitPrice.toLocaleString('id-ID')}</Text>
                      </View>
                      <TouchableOpacity
                        onPress={() => setPoItems(poItems.filter((_, i) => i !== index))}
                        hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                        accessible
                        accessibilityRole="button"
                        accessibilityLabel={`Hapus ${item.productName} dari PO`}
                      >
                        <Ionicons name="trash-outline" size={18} color={Colors.error} />
                      </TouchableOpacity>
                    </View>
                  </View>
                ))
              )}
            </GlassCard>

            {/* Financial Calculations */}
            <GlassCard padding={16} style={styles.createCard}>
              <Text style={styles.formGroupTitle}>Rincian Finansial</Text>
              
              <View style={styles.rowBetween}>
                <Text style={styles.totalRowLabel}>Subtotal</Text>
                <Text style={styles.totalRowVal}>Rp {subtotal.toLocaleString('id-ID')}</Text>
              </View>

              <View style={[styles.rowBetween, { marginTop: Spacing.sm }]}>
                <Text style={styles.inputLabel}>Diskon Global (Rp)</Text>
                <TextInput
                  style={[styles.textInput, { width: 140, height: 38, textAlign: 'right' }]}
                  value={globalDiscount}
                  onChangeText={setGlobalDiscount}
                  keyboardType="numeric"
                  returnKeyType="next"
                  accessible
                  accessibilityLabel="Diskon global dalam Rupiah"
                />
              </View>

              <View style={[styles.rowBetween, { marginTop: Spacing.sm }]}>
                <Text style={styles.inputLabel}>Pajak (%)</Text>
                <TextInput
                  style={[styles.textInput, { width: 140, height: 38, textAlign: 'right' }]}
                  value={globalTaxPercent}
                  onChangeText={setGlobalTaxPercent}
                  keyboardType="numeric"
                  returnKeyType="next"
                  accessible
                  accessibilityLabel="Pajak dalam persen"
                />
              </View>

              <View style={[styles.divider, { marginVertical: Spacing.sm }]} />

              <View style={styles.rowBetween}>
                <Text style={[styles.totalRowLabel, { fontWeight: 'bold' }]}>Grand Total</Text>
                <Text style={[styles.totalRowVal, { fontWeight: 'bold', color: Colors.primaryStart }]}>
                  Rp {grandTotal.toLocaleString('id-ID')}
                </Text>
              </View>

              <View style={[styles.rowBetween, { marginTop: Spacing.sm }]}>
                <Text style={styles.inputLabel}>Dibayar (Rp)</Text>
                <TextInput
                  style={[styles.textInput, { width: 140, height: 38, textAlign: 'right' }]}
                  value={paidAmount}
                  onChangeText={setPaidAmount}
                  keyboardType="numeric"
                  returnKeyType="done"
                  accessible
                  accessibilityLabel="Jumlah dibayar dalam Rupiah"
                />
              </View>

              <View style={[styles.rowBetween, { marginTop: Spacing.sm }]}>
                <Text style={[styles.totalRowLabel, { color: Colors.warning }]}>Kekurangan (Hutang)</Text>
                <Text style={[styles.totalRowVal, { color: Colors.warning, fontWeight: 'bold' }]}>
                  Rp {remainingDebt.toLocaleString('id-ID')}
                </Text>
              </View>
            </GlassCard>

            {/* Actions */}
            <View style={{ gap: Spacing.md, marginTop: Spacing.xl, marginBottom: Spacing['3xl'] }}>
              <GradientButton
                title={isCreatingPO ? 'Menyimpan...' : 'Simpan Purchase Order'}
                onPress={handleCreatePO}
                variant="success"
                fullWidth
                loading={isCreatingPO}
                disabled={isCreatingPO}
              />
              <GradientButton title="Batal" onPress={() => setShowCreateModal(false)} variant="outline" fullWidth />
            </View>

          </ScrollView>
          </KeyboardAvoidingView>
        </SafeAreaView>
      </Modal>

      {/* ─── WS-1 (paket ke-5): KELOLA SUPPLIER MODAL ─── */}
      {/* Dibuka dari tombol "+ Kelola Supplier" di modal Buat PO. Sebelumnya
          tombol itu hanya mengubah state showSupplierModal tanpa ada modal
          yang dirender, jadi tidak terjadi apa-apa. Modal ini modal layar
          penuh (pola yang sama dengan modal Detail & Buat PO): latar solid,
          bisa di-scroll sampai bawah, tombol tidak terpotong. */}
      <Modal visible={showSupplierModal} animationType="slide" onRequestClose={() => setShowSupplierModal(false)}>
        <SafeAreaView style={styles.modalContainer}>
          <View style={styles.modalHeader}>
            <TouchableOpacity
              onPress={() => setShowSupplierModal(false)}
              style={styles.backBtn}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              accessible
              accessibilityRole="button"
              accessibilityLabel="Kembali"
            >
              <Ionicons name="arrow-back" size={24} color={Colors.textPrimary} />
            </TouchableOpacity>
            <Text style={styles.modalHeaderTitle} numberOfLines={1}>Kelola Supplier</Text>
            <View style={{ width: 24 }} />
          </View>

          <KeyboardAvoidingView
            behavior={Platform.OS === 'ios' ? 'padding' : undefined}
            style={{ flex: 1 }}
          >
          <ScrollView keyboardShouldPersistTaps="handled" style={styles.modalScroll} contentContainerStyle={styles.modalContent}>
            {/* Daftar supplier — ketuk untuk memilih di form PO */}
            <Text style={styles.modalSectionTitle}>Pilih Supplier</Text>
            <GlassCard padding={16} style={styles.createCard}>
              {suppliers.length === 0 ? (
                <Text style={styles.emptyItemsText}>Belum ada supplier. Tambahkan di bawah.</Text>
              ) : (
                suppliers.map((supp, index) => (
                  <View key={supp.id}>
                    {index > 0 && <View style={styles.divider} />}
                    <View style={styles.rowBetween}>
                      <TouchableOpacity
                        style={{ flex: 1 }}
                        onPress={() => {
                          setSelectedSupplierId(supp.id);
                          setShowSupplierModal(false);
                        }}
                        accessible
                        accessibilityRole="button"
                        accessibilityLabel={`Pilih supplier ${supp.name}`}
                      >
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: Spacing.sm }}>
                          <View style={{ flex: 1 }}>
                            <Text style={[styles.itemName, selectedSupplierId === supp.id && { color: Colors.primaryStart }]} numberOfLines={1}>
                              {supp.name}
                            </Text>
                            <Text style={styles.itemCode} numberOfLines={1}>
                              {supp.code}{supp.phone ? ` • ${supp.phone}` : ''}
                            </Text>
                          </View>
                          {selectedSupplierId === supp.id && (
                            <Ionicons name="checkmark-circle" size={22} color={Colors.primaryStart} />
                          )}
                        </View>
                      </TouchableOpacity>
                      <View style={{ flexDirection: 'row', alignItems: 'center', marginLeft: Spacing.sm }}>
                        <TouchableOpacity
                          onPress={() => handleEditSupplier(supp)}
                          style={styles.suppIconBtn}
                          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                          accessible
                          accessibilityRole="button"
                          accessibilityLabel={`Ubah supplier ${supp.name}`}
                        >
                          <Ionicons name="create-outline" size={20} color={Colors.primaryStart} />
                        </TouchableOpacity>
                        <TouchableOpacity
                          onPress={() => handleDeleteSupplier(supp.id)}
                          style={styles.suppIconBtn}
                          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                          accessible
                          accessibilityRole="button"
                          accessibilityLabel={`Hapus supplier ${supp.name}`}
                        >
                          <Ionicons name="trash-outline" size={20} color={Colors.error} />
                        </TouchableOpacity>
                      </View>
                    </View>
                  </View>
                ))
              )}
            </GlassCard>

            {/* Form tambah / ubah supplier */}
            <Text style={styles.modalSectionTitle}>{suppId ? 'Ubah Supplier' : 'Tambah Supplier Baru'}</Text>
            <GlassCard padding={16} style={styles.createCard}>
              <View style={styles.inputGroup}>
                <Text style={styles.inputLabel}>Nama Supplier *</Text>
                <TextInput
                  style={styles.textInput}
                  value={suppName}
                  onChangeText={setSuppName}
                  placeholder="Contoh: CV. Maju Bersama"
                  placeholderTextColor={Colors.textTertiary}
                  returnKeyType="next"
                  accessible
                  accessibilityLabel="Nama supplier"
                />
              </View>

              <View style={styles.inputGroup}>
                <Text style={styles.inputLabel}>Kode Supplier</Text>
                <TextInput
                  style={styles.textInput}
                  value={suppCode}
                  onChangeText={setSuppCode}
                  placeholder="Kosongkan = dibuat otomatis (SUP-xxx)"
                  placeholderTextColor={Colors.textTertiary}
                  autoCapitalize="characters"
                  returnKeyType="next"
                  accessible
                  accessibilityLabel="Kode supplier, opsional"
                />
              </View>

              <View style={styles.inputGroup}>
                <Text style={styles.inputLabel}>Nomor Telepon *</Text>
                <TextInput
                  style={styles.textInput}
                  value={suppPhone}
                  onChangeText={setSuppPhone}
                  placeholder="Contoh: 081234567890"
                  placeholderTextColor={Colors.textTertiary}
                  keyboardType="phone-pad"
                  returnKeyType="next"
                  accessible
                  accessibilityLabel="Nomor telepon supplier"
                />
              </View>

              <View style={styles.inputGroup}>
                <Text style={styles.inputLabel}>Alamat</Text>
                <TextInput
                  style={[styles.textInput, { height: 60, textAlignVertical: 'top', paddingTop: 8 }]}
                  value={suppAddress}
                  onChangeText={setSuppAddress}
                  placeholder="Contoh: Jl. Contoh No. 123"
                  placeholderTextColor={Colors.textTertiary}
                  multiline
                  returnKeyType="done"
                  accessible
                  accessibilityLabel="Alamat supplier"
                />
              </View>

              <View style={{ gap: Spacing.md, marginTop: Spacing.md }}>
                <GradientButton
                  title={savingSupplier ? 'Menyimpan...' : suppId ? 'Simpan Perubahan' : 'Simpan Supplier'}
                  onPress={handleSaveSupplier}
                  variant="success"
                  fullWidth
                  loading={savingSupplier}
                  disabled={savingSupplier}
                />
                {suppId ? (
                  <GradientButton
                    title="Batal Ubah"
                    onPress={() => {
                      setSuppId('');
                      setSuppName('');
                      setSuppCode('');
                      setSuppPhone('');
                      setSuppAddress('');
                    }}
                    variant="outline"
                    fullWidth
                  />
                ) : (
                  <GradientButton
                    title="Tutup"
                    onPress={() => setShowSupplierModal(false)}
                    variant="outline"
                    fullWidth
                  />
                )}
              </View>
            </GlassCard>

            {/* Ruang bawah supaya tombol tidak terpotong */}
            <View style={{ height: Spacing['3xl'] }} />
          </ScrollView>
          </KeyboardAvoidingView>
        </SafeAreaView>
      </Modal>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: 'transparent',  // WS-6: tembus ke AppBackground app-wide
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    height: 64,
    backgroundColor: Colors.surface,
    borderBottomWidth: 1,
    borderColor: Colors.border,
    paddingHorizontal: Spacing.lg,
  },
  backBtn: {
    padding: 4,
  },
  addBtn: {
    padding: 4,
  },
  deleteBtn: {
    padding: 4,
  },
  headerTitle: {
    fontSize: FontSize.md,
    fontWeight: FontWeight.bold,
    color: Colors.textPrimary,
    letterSpacing: 0.5,
  },
  filterSection: {
    padding: Spacing.lg,
    backgroundColor: Colors.surface,
    borderBottomWidth: 1,
    borderColor: Colors.border,
    gap: Spacing.sm,
  },
  searchWrapper: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: Colors.glass,
    borderRadius: BorderRadius.md,
    borderWidth: 1,
    borderColor: Colors.glassBorder,
    height: 44,
    paddingHorizontal: Spacing.md,
    gap: Spacing.sm,
  },
  searchInput: {
    flex: 1,
    color: Colors.textPrimary,
    fontSize: FontSize.sm,
  },
  statusFilters: {
    gap: Spacing.sm,
    paddingVertical: 4,
  },
  filterBadge: {
    paddingHorizontal: Spacing.md,
    paddingVertical: 6,
    borderRadius: BorderRadius.full,
    backgroundColor: Colors.glass,
    borderWidth: 1,
    borderColor: Colors.glassBorder,
  },
  filterBadgeActive: {
    backgroundColor: Colors.primaryStart,
    borderColor: Colors.primaryStart,
  },
  filterText: {
    fontSize: FontSize.xs,
    color: Colors.textSecondary,
    fontWeight: FontWeight.medium,
  },
  filterTextActive: {
    color: '#fff',
    fontWeight: FontWeight.bold,
  },
  tableContainer: { flex: 1 },
  listContent: { paddingBottom: Spacing.xl },
  tableHeader: {
    flexDirection: 'row',
    backgroundColor: Colors.surface,
    paddingVertical: 12,
    paddingHorizontal: 12,
    borderBottomWidth: 1,
    borderColor: Colors.border,
    alignItems: 'center',
  },
  tableHeaderText: {
    fontSize: 11,
    fontWeight: 'bold',
    color: Colors.textSecondary,
    textTransform: 'uppercase',
  },
  tableRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 14,
    paddingHorizontal: 12,
    backgroundColor: Colors.background,
    borderBottomWidth: 1,
    borderColor: Colors.border + '80',
  },
  tableRowEven: {
    backgroundColor: Colors.surface,
  },
  tableCell: {
    fontSize: 12,
    color: Colors.textPrimary,
  },
  statusBadgeSm: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
    alignItems: 'center',
    justifyContent: 'center',
  },
  statusTextSm: { fontSize: 9, fontWeight: 'bold' },
  // WS-6: DIHAPUS — style poCard, poNumber, supplierName, purchaseDate,
  // totalLabel, totalValue, itemsCount tidak pernah dipakai (kartu PO lama;
  // tampilannya sekarang memakai GlassCard + style details*).
  statusBadge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: BorderRadius.sm,
  },
  statusText: {
    fontSize: 9,
    fontWeight: FontWeight.bold,
  },
  divider: {
    height: 1,
    backgroundColor: Colors.border,
    marginVertical: Spacing.md,
  },
  rowBetween: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  loadingContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  emptyContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: Spacing['5xl'],
    gap: Spacing.sm,
  },
  emptyText: {
    color: Colors.textTertiary,
    fontSize: FontSize.sm,
  },
  emptyTitle: {
    fontSize: FontSize.lg,
    fontWeight: FontWeight.bold,
    color: Colors.textPrimary,
  },
  emptyDesc: {
    fontSize: FontSize.sm,
    color: Colors.textSecondary,
    textAlign: 'center',
  },
  modalContainer: {
    flex: 1,
    backgroundColor: Colors.background,
  },
  modalHeaderTitle: {
    fontSize: FontSize.lg,
    fontWeight: FontWeight.bold,
    color: Colors.textPrimary,
  },
  modalScroll: {
    flex: 1,
  },
  modalContent: {
    padding: Spacing.lg,
    flexGrow: 1,
    paddingBottom: Spacing.xl,
  },
  detailsCard: {
    backgroundColor: '#FFFFFF',
    marginBottom: Spacing.md,
  },
  detailsPoNum: {
    fontSize: FontSize.lg,
    fontWeight: FontWeight.bold,
    color: Colors.primaryStart,
  },
  detailsLabel: {
    fontSize: 10,
    fontWeight: FontWeight.bold,
    color: Colors.textTertiary,
    marginBottom: 4,
  },
  detailsVal: {
    fontSize: FontSize.md,
    color: Colors.textPrimary,
    fontWeight: FontWeight.semibold,
    flexShrink: 1,
  },
  detailsSubVal: {
    fontSize: FontSize.xs,
    color: Colors.textSecondary,
    marginTop: 2,
  },
  modalSectionTitle: {
    fontSize: FontSize.xs,
    fontWeight: FontWeight.bold,
    color: Colors.textTertiary,
    textTransform: 'uppercase',
    letterSpacing: 0.8,
    marginVertical: Spacing.md,
    marginLeft: 4,
  },
  itemName: {
    fontSize: FontSize.md,
    fontWeight: FontWeight.bold,
    color: Colors.textPrimary,
  },
  itemCode: {
    fontSize: FontSize.xs,
    color: Colors.textTertiary,
    marginTop: 2,
  },
  itemQty: {
    fontSize: FontSize.sm,
    fontWeight: FontWeight.bold,
    color: Colors.success,
  },
  itemPrice: {
    fontSize: 10,
    color: Colors.textTertiary,
    marginTop: 1,
  },
  itemSub: {
    fontSize: 11,
    fontWeight: FontWeight.bold,
    color: Colors.textPrimary,
    marginTop: 1,
  },
  totalRowLabel: {
    fontSize: FontSize.sm,
    color: Colors.textSecondary,
  },
  totalRowVal: {
    fontSize: FontSize.sm,
    fontWeight: FontWeight.bold,
    color: Colors.textPrimary,
    flexShrink: 1,
  },
  // Create PO styles
  createCard: {
    backgroundColor: '#FFFFFF',
    marginBottom: Spacing.lg,
  },
  formGroupTitle: {
    fontSize: FontSize.md,
    fontWeight: FontWeight.bold,
    color: Colors.textPrimary,
    marginBottom: Spacing.md,
  },
  inputGroup: {
    marginBottom: Spacing.md,
  },
  inputLabel: {
    fontSize: FontSize.xs,
    fontWeight: FontWeight.semibold,
    color: Colors.textSecondary,
    marginBottom: 6,
  },
  textInput: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1.5,
    borderColor: Colors.border,
    borderRadius: BorderRadius.md,
    height: 48,
    paddingHorizontal: Spacing.md,
    fontSize: FontSize.sm,
    color: Colors.textPrimary,
  },
  // Field yang gagal validasi: garis tepi merah.
  inputError: {
    borderColor: Colors.error,
  },
  // Pesan validasi inline di bawah field (bukan Alert).
  fieldError: {
    fontSize: FontSize.xs,
    color: Colors.error,
    marginTop: 4,
  },
  pickerContainer: {
    height: 40,
  },
  pickerScroll: {
    gap: Spacing.sm,
  },
  pickerOption: {
    backgroundColor: Colors.glass,
    borderWidth: 1,
    borderColor: Colors.glassBorder,
    paddingHorizontal: Spacing.md,
    borderRadius: BorderRadius.full,
    alignItems: 'center',
    justifyContent: 'center',
    height: 34,
  },
  pickerOptionActive: {
    backgroundColor: Colors.primaryStart,
    borderColor: Colors.primaryStart,
  },
  pickerOptionText: {
    fontSize: FontSize.xs,
    color: Colors.textSecondary,
    fontWeight: FontWeight.semibold,
  },
  pickerOptionTextActive: {
    color: '#FFFFFF',
  },
  emptyItemsText: {
    color: Colors.textTertiary,
    fontSize: FontSize.xs,
    textAlign: 'center',
    paddingVertical: Spacing.lg,
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    height: 64,
    backgroundColor: Colors.surface,
    borderBottomWidth: 1,
    borderColor: Colors.border,
    paddingHorizontal: Spacing.lg,
  },
  // WS-1 (paket ke-5): tombol ikon ubah/hapus di tiap baris supplier.
  suppIconBtn: {
    padding: 6,
  },
});

export default PurchaseScreen;

import React, { useState, useEffect } from 'react';
import {
  View,
  Text,
  StyleSheet,
  FlatList,
  TextInput,
  TouchableOpacity,
  ScrollView,
  Modal,
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  BackHandler,
  Image,
  Alert,
  Linking,
  TouchableWithoutFeedback,
} from 'react-native';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useCartStore } from '../stores/cart.store';
import { productService } from '../services/product.service';
import { masterService } from '../services/master.service';
import { salesService, CheckoutPayload } from '../services/sales.service';
import { Colors, BorderRadius, Spacing, FontSize, FontWeight } from '../constants/theme';
import { GlassCard, GradientButton, ProofImageUploader } from '../components/ui';
import type { Product, Category, Customer, CartItem, PaymentMethod, Salesman } from '../types';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { printInvoice, shareInvoicePdf } from '../utils/invoicePdf';
import { getOrCreateIntent, clearIntent, stableFingerprint } from '../utils/intentKey';
import { parseRupiah, parseQuantity } from '../utils/moneyInput';
import { mergeUniqueById } from '../utils/list';
import { AppToast } from '../utils/toast';

export const POSScreen: React.FC = () => {
  const {
    items,
    selectedCustomerId,
    discount,
    notes,
    addItem,
    removeItem,
    updateQuantity,
    updateItemDiscount,
    updateItemUnit,
    updateItemPrice,
    setCustomer,
    setDiscount,
    setNotes,
    clearCart,
    getCalculation,
    heldCarts,
    holdCart,
    resumeCart,
    removeHeldCart,
  } = useCartStore();

  // Component States
  const [products, setProducts] = useState<Product[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  // Salesman untuk transaksi ini (PKG-D, perbaikan 7 item #5) — opsional,
  // default "Tanpa Sales". Pilihan dipertahankan selama sesi POS.
  const [salesmen, setSalesmen] = useState<Salesman[]>([]);
  const [selectedSalesmanId, setSelectedSalesmanId] = useState<string | null>(null);
  const [selectedCategory, setSelectedCategory] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [loadingProducts, setLoadingProducts] = useState(false);
  // UI-006/UI-120: gagal muat produk dulu diam-diam (hanya console.warn)
  // sehingga grid kosong tanpa penjelasan. productsError memicu empty
  // state error + tombol Muat Ulang.
  const [productsError, setProductsError] = useState(false);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [loadingMore, setLoadingMore] = useState(false);

  // Cart & Checkout Modals
  const [showCartModal, setShowCartModal] = useState(false);
  const [showCheckoutModal, setShowCheckoutModal] = useState(false);
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('CASH');
  const [paidAmount, setPaidAmount] = useState('');
  const [processingCheckout, setProcessingCheckout] = useState(false);
  // Ronde 3 (LOG-B/M-03/M-04): kunci niat checkout kini dipersist via
  // `intentKey` (AsyncStorage), bukan useRef — retry sesudah app
  // ditutup memakai kunci yang sama, dan kunci berganti bila isi
  // keranjang berubah. Lihat `handleCheckoutSubmit`.
  const [paymentProofUrl, setPaymentProofUrl] = useState<string | null>(null);

  // Unit Selection Modal for adding item
  const [showUnitModal, setShowUnitModal] = useState(false);
  const [activeProductForUnit, setActiveProductForUnit] = useState<Product | null>(null);

  // Scanner States
  const [showScanner, setShowScanner] = useState(false);
  const [scanned, setScanned] = useState(false);
  const [permission, requestPermission] = useCameraPermissions();

  // Add Customer States
  const [showAddCustomer, setShowAddCustomer] = useState(false);
  const [newCustomerName, setNewCustomerName] = useState('');
  const [newCustomerPhone, setNewCustomerPhone] = useState('');
  const [savingCustomer, setSavingCustomer] = useState(false);
  const [customerSearch, setCustomerSearch] = useState('');
  const [showHeldCartsModal, setShowHeldCartsModal] = useState(false);

  // Checkout Success Modal States
  const [showSuccessModal, setShowSuccessModal] = useState(false);
  const [createdSale, setCreatedSale] = useState<any | null>(null);
  // QA fix M-38: detail penjualan (termasuk item struk) diambil di background
  // setelah checkout. Selama detail belum kembali, tombol cetak/bagikan
  // dimatikan supaya struk tidak tercetak kosong.
  const [isSaleDetailLoading, setIsSaleDetailLoading] = useState(false);
  // Ronde 3 (M-11): bila ambil detail gagal, tampilkan tombol muat ulang
  // supaya cetak/bagikan tidak mati permanen.
  const [saleDetailError, setSaleDetailError] = useState(false);

  // Ambil detail lengkap penjualan untuk cetak struk. Dipakai sesudah
  // checkout sukses dan oleh tombol "Muat Ulang Detail" bila gagal.
  const loadSaleDetail = (saleId: string) => {
    setIsSaleDetailLoading(true);
    setSaleDetailError(false);
    salesService.getSaleById(saleId).then((detailRes) => {
      if (detailRes.success && detailRes.data) {
        setCreatedSale(detailRes.data);
      } else {
        setSaleDetailError(true);
      }
    }).catch(() => {
      setSaleDetailError(true);
    }).finally(() => setIsSaleDetailLoading(false));
  };

  const navigation = useNavigation<any>();

  // Handle hardware back button navigation
  useFocusEffect(
    React.useCallback(() => {
      const onBackPress = () => {
        if (showScanner) {
          setShowScanner(false);
          return true;
        }
        if (showAddCustomer) {
          setShowAddCustomer(false);
          return true;
        }
        if (showSuccessModal) {
          setShowSuccessModal(false);
          setCreatedSale(null);
          return true;
        }
        if (showCheckoutModal) {
          setShowCheckoutModal(false);
          return true;
        }
        if (showCartModal) {
          setShowCartModal(false);
          return true;
        }
        if (showUnitModal) {
          setShowUnitModal(false);
          setActiveProductForUnit(null);
          return true;
        }
        // UI-102: modal Keranjang Tersimpan dulu tidak diperiksa — Back
        // malah pindah ke Dashboard sementara modal tetap true, jadi
        // kembali ke Kasir modal muncul lagi tanpa diminta.
        if (showHeldCartsModal) {
          setShowHeldCartsModal(false);
          return true;
        }
        navigation.navigate('Dashboard');
        return true;
      };

      const subscription = BackHandler.addEventListener('hardwareBackPress', onBackPress);

      return () => subscription.remove();
    }, [navigation, showScanner, showAddCustomer, showSuccessModal, showCheckoutModal, showCartModal, showUnitModal, showHeldCartsModal, activeProductForUnit])
  );

  // Automatically select default customer when list is loaded or selectedCustomerId is cleared
  // Hanya customer UMUM yang boleh terpilih otomatis — jangan pernah
  // fallback ke customers[0] (bisa jadi customer REGULAR/GROSIR).
  // Kalau tidak ada customer UMUM, tidak ada yang terpilih otomatis.
  useEffect(() => {
    if (!selectedCustomerId && customers.length > 0) {
      const umumCust = customers.find((c) => c.type === 'UMUM' || c.name.toUpperCase() === 'UMUM');
      if (umumCust) {
        setCustomer(umumCust.id);
      }
    }
  }, [selectedCustomerId, customers]);

  // Fetch initial data
  const loadInitialData = async (selectCustomerId?: string) => {
    try {
      const [catRes, custRes, salesmenRes] = await Promise.all([
        productService.getCategories(),
        masterService.getCustomers(),
        // Daftar salesman (PKG-D #5) — gagal dimuat tidak apa-apa, POS
        // tetap jalan dengan pilihan "Tanpa Sales" (mis. backend PKG-A
        // belum di-deploy).
        salesService.getSalesmen(),
      ]);

      if (catRes.success && catRes.data) {
        setCategories(catRes.data);
      }
      if (custRes.success && custRes.data?.customers) {
        setCustomers(custRes.data.customers);
        
        if (selectCustomerId) {
          setCustomer(selectCustomerId);
        }
      }
      if (salesmenRes.success && salesmenRes.data) {
        setSalesmen(salesmenRes.data);
      }
    } catch (e) {
      console.warn('[POS] Error loading master data:', e);
    }
  };

  const loadProducts = async (search = '', catId = null, pageNum = 1, resetList = true) => {
    if (pageNum === 1) {
      setLoadingProducts(true);
    } else {
      setLoadingMore(true);
    }
    try {
      const res = await productService.getProducts({
        search: search || undefined,
        categoryId: catId || undefined,
        isActive: true,
        page: pageNum,
        limit: 16,
      });
      if (res.success && res.data) {
        const fetchedProducts = res.data.products;
        setProductsError(false);
        if (resetList || pageNum === 1) {
          setProducts(fetchedProducts);
        } else {
          setProducts((prev) => mergeUniqueById(prev, fetchedProducts));
        }
        if (res.data.pagination) {
          setTotalPages(res.data.pagination.totalPages || 1);
        }
      } else {
        setProductsError(true);
      }
    } catch (e) {
      console.warn('[POS] Error loading products:', e);
      setProductsError(true);
    } finally {
      setLoadingProducts(false);
      setLoadingMore(false);
    }
  };

  useEffect(() => {
    loadInitialData();
    // loadProducts() is handled by the debounce effect now to prevent double-fetch on mount
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Debounced Search Effect
  useEffect(() => {
    const delayDebounceFn = setTimeout(() => {
      setPage(1);
      loadProducts(searchQuery, selectedCategory as any, 1, true);
    }, 400);

    return () => clearTimeout(delayDebounceFn);
  }, [searchQuery]); // Run when searchQuery changes

  const handleSearch = (text: string) => {
    setSearchQuery(text);
    // Pemuatan data akan dipicu oleh useEffect debounce di atas
  };

  const handleCategorySelect = (catId: string | null) => {
    setSelectedCategory(catId);
    setPage(1);
    loadProducts(searchQuery, catId as any, 1, true);
  };

  const loadMore = () => {
    if (!loadingMore && page < totalPages) {
      const nextPage = page + 1;
      setPage(nextPage);
      loadProducts(searchQuery, selectedCategory as any, nextPage, false);
    }
  };

  const triggerAddItem = (product: Product) => {
    const units = product.productUnits || [];
    if (units.length > 1) {
      // Show modal to choose unit
      setActiveProductForUnit(product);
      setShowUnitModal(true);
    } else if (units.length === 1) {
      // Add immediately with primary unit
      addItem(product, units[0].unitId);
    } else {
      // UI-007: 'Eror' typo -> 'Error'.
      AppToast.info('Error', 'Produk tidak memiliki unit penjualan.');
    }
  };

  const handleSelectUnitAndAdd = (unitId: string) => {
    if (activeProductForUnit) {
      addItem(activeProductForUnit, unitId);
    }
    setShowUnitModal(false);
    setActiveProductForUnit(null);
  };

  const calculation = getCalculation();

  // Camera handler
  const handleBarcodeScanned = ({ type, data }: { type: string; data: string }) => {
    setScanned(true);
    setSearchQuery(data);
    loadProducts(data);
    setShowScanner(false);
  };

  const openScanner = () => {
    if (!permission) {
      requestPermission();
    } else if (!permission.granted) {
      // UI-009 (kat. D): bila izin ditolak permanen ("Jangan tanya lagi"),
      // requestPermission tidak akan memunculkan dialog lagi — arahkan ke
      // Pengaturan aplikasi, jangan hanya toast berulang.
      if (permission.canAskAgain === false) {
        Alert.alert(
          'Izin Kamera Dibutuhkan',
          'Izin kamera ditolak permanen. Aktifkan izin kamera di Pengaturan aplikasi supaya bisa memindai barcode.',
          [
            { text: 'Nanti', style: 'cancel' },
            { text: 'Buka Pengaturan', onPress: () => Linking.openSettings() },
          ],
        );
        return;
      }
      AppToast.error('Izin Kamera', 'Aplikasi membutuhkan izin untuk menggunakan kamera.');
      requestPermission();
      return;
    }
    setScanned(false);
    setShowScanner(true);
  };

  // Add Customer handler
  const handleSaveCustomer = async () => {
    if (!newCustomerName) {
      AppToast.error('Peringatan', 'Nama pelanggan wajib diisi.');
      return;
    }
    setSavingCustomer(true);
    try {
      const res = await masterService.createCustomer({
        name: newCustomerName,
        phone: newCustomerPhone,
        type: 'REGULER',
      } as any);
      if (res.success && res.data) {
        AppToast.success('Sukses', 'Pelanggan berhasil ditambahkan');
        setShowAddCustomer(false);
        setNewCustomerName('');
        setNewCustomerPhone('');
        loadInitialData(res.data.id); // Refresh & select newly added customer
      } else {
        AppToast.error('Gagal', res.error || 'Gagal menambahkan pelanggan');
      }
    } catch (e) {
      AppToast.error('Error', 'Terjadi kesalahan sistem');
    } finally {
      setSavingCustomer(false);
    }
  };

  // Ronde 3 (M-05): sebelum checkout, cocokkan harga & stok keranjang
  // dengan data master terbaru. Server menghitung ulang dari harga
  // master dan menolak stok kurang — tanpa cek ini, kasir baru tahu
  // setelah uang tunai diserahkan ("uang pas" versi APK ditolak server).
  // Kembalikan false bila submit harus dibatalkan (pesan sudah tampil).
  // Best-effort: produk yang gagal dimuat dilewati (server penegak akhir).
  const revalidateCartBeforeCheckout = async (): Promise<boolean> => {
    let priceChanged = false;
    for (const item of items) {
      try {
        const res = await productService.getProductById(item.productId);
        if (!res.success || !res.data) continue;
        const unit = res.data.productUnits?.find((pu: any) => pu.id === item.productUnitId);
        if (unit && unit.sellPrice !== item.unitPrice) {
          updateItemPrice(item.id, unit.sellPrice);
          priceChanged = true;
        }
        if (typeof res.data.currentStock === 'number' && item.quantity > res.data.currentStock) {
          AppToast.error(
            'Stok Kurang',
            `Stok ${item.productName} tinggal ${res.data.currentStock}, keranjang minta ${item.quantity}. Kurangi dulu.`,
          );
          return false;
        }
      } catch {
        // Lewati — server yang memutuskan saat checkout.
      }
    }
    if (priceChanged) {
      AppToast.info(
        'Harga Berubah',
        'Harga beberapa produk berubah. Total sudah diperbarui — periksa lagi sebelum bayar.',
      );
      return false;
    }
    return true;
  };

  const handleCheckoutSubmit = async () => {
    // Ronde 3 (M-12): guard di fungsi, bukan hanya prop disabled — dua
    // ketukan cepat sebelum re-render tidak boleh menjalankan handler 2x.
    if (processingCheckout) return;
    // APK-LOW-08: jangan kirim checkout dengan keranjang kosong —
    // server harus menolak, tapi klien tidak boleh mengirimnya.
    if (items.length === 0) {
      AppToast.info('Perhatian', 'Keranjang masih kosong. Tambahkan produk terlebih dahulu.');
      return;
    }
    // Ronde 3 (LOG-C/M-02): jumlah bayar/DP diparse sebagai Rupiah id-ID.
    // "100.000" = Rp 100.000 (bukan Rp 100); "abc" ditolak; pecahan ditolak.
    const payNum = paidAmount.trim() === '' ? 0 : parseRupiah(paidAmount);
    if (payNum === null) {
      AppToast.info('Perhatian', 'Jumlah bayar tidak valid. Masukkan angka Rupiah bulat (mis. 100000).');
      return;
    }
    if (paymentMethod === 'CASH' && payNum < calculation.grandTotal) {
      AppToast.info('Perhatian', 'Jumlah bayar kurang dari total belanja.');
      return;
    }

    if (paymentMethod === 'CREDIT' && payNum > calculation.grandTotal) {
      AppToast.info('Perhatian', 'Jumlah DP tidak boleh melebihi grand total.');
      return;
    }

    // Validasi customer wajib dipilih
    if (!selectedCustomerId) {
      AppToast.info('Perhatian', 'Silakan pilih pelanggan terlebih dahulu.');
      return;
    }

    // QA fix M-29: Piutang (CREDIT) tidak boleh untuk pelanggan UMUM —
    // hutang tanpa identitas pelanggan tidak bisa ditagih. Pilih pelanggan
    // terdaftar dulu, atau bayar Tunai.
    if (paymentMethod === 'CREDIT') {
      const selectedCustomer = customers.find((c) => c.id === selectedCustomerId);
      const isUmum = selectedCustomer?.type === 'UMUM' || (selectedCustomer?.name || '').toUpperCase() === 'UMUM';
      if (isUmum) {
        AppToast.info('Perhatian', 'Piutang tidak bisa untuk pelanggan UMUM. Pilih pelanggan terdaftar dulu, atau bayar Tunai.');
        return;
      }
    }

    // Hitung paidAmount (DP untuk Credit, Jumlah bayar untuk Cash, Grand total untuk yang lain)
    let effectivePaid = calculation.grandTotal;
    let changeAmount = 0;

    if (paymentMethod === 'CASH') {
      effectivePaid = payNum;
      changeAmount = Math.max(0, payNum - calculation.grandTotal);
    } else if (paymentMethod === 'CREDIT') {
      effectivePaid = payNum; // DP
      changeAmount = 0;
    }

    setProcessingCheckout(true);
    try {
      // Ronde 3 (M-05): cocokkan harga & stok dulu; batalkan submit bila
      // harga berubah (kasir periksa total baru) atau stok kurang.
      if (!(await revalidateCartBeforeCheckout())) return;
      const payloadCore = {
        customerId: selectedCustomerId,
        // Salesman yang menangani transaksi ini (PKG-D #5) — dicatat
        // internal saja, TIDAK PERNAH dicetak di invoice/struk.
        salesmanId: selectedSalesmanId || undefined,
        items: items.map((item) => ({
          productId: item.productId,
          productUnitId: item.productUnitId, // ← KRITIS: pakai productUnitId dari CartItem
          quantity: item.quantity,
          unitPrice: item.unitPrice,
          discount: item.discount,
          subtotal: item.subtotal,           // ← KRITIS: sudah dihitung di cart.store
        })),
        totalAmount: calculation.subtotal,   // ← KRITIS: total sebelum diskon global & pajak
        // QA fix M-28: kirim TOTAL diskon (per-item + global). Sebelumnya
        // hanya diskon global yang dikirim, jadi di backend
        // totalAmount - discount != grandTotal (selisih = diskon per-item).
        discount: calculation.totalDiscount,
        tax: calculation.tax,
        grandTotal: calculation.grandTotal,  // ← KRITIS: final total
        paymentMethod,
        paidAmount: effectivePaid,
        changeAmount,                        // ← KRITIS: kembalian
        notes: paymentProofUrl
          ? (notes ? `${notes}\n[BUKTI_TF]: ${paymentProofUrl}` : `[BUKTI_TF]: ${paymentProofUrl}`)
          : (notes || undefined),
      };
      // Ronde 3 (LOG-B/M-03/M-04): kunci niat dipersist + fingerprint isi.
      // Retry niat yang sama memakai kunci yang sama (server me-replay);
      // isi berubah -> kunci baru (tidak lagi 409 macet).
      const intent = await getOrCreateIntent('checkout', stableFingerprint(payloadCore));
      const payload: CheckoutPayload = {
        ...payloadCore,
        idempotencyKey: intent.key,
      };

      const res = await salesService.checkout(payload);
      if (res.success && res.data) {
        await clearIntent('checkout');
        // "Secepat kilat": Segera kosongkan keranjang dan buka modal sukses
        clearCart();
        setPaidAmount('');
        setPaymentProofUrl(null);
        setShowCheckoutModal(false);
        setShowCartModal(false);
        setShowSuccessModal(true); 
        setCreatedSale(res.data); // Set data awal dulu biar langsung muncul

        // Ambil detail lengkap untuk cetak struk secara background
        loadSaleDetail(res.data.id);

        // Refresh stock secara background tanpa memblokir UI
        loadProducts();
      } else {
        AppToast.error('Gagal', res.error || 'Transaksi gagal diproses.');
      }
    } catch (e) {
      // UI-007: 'Eror' typo -> 'Error'.
      AppToast.info('Error', 'Terjadi kesalahan sistem.');
    } finally {
      setProcessingCheckout(false);
    }
  };

  return (
    <View style={styles.container}>
      {/* Search & Category Header */}
      <View style={styles.header}>
        <View style={styles.searchWrapper}>
          <Ionicons name="search-outline" size={20} color={Colors.textTertiary} />
          <TextInput
            style={styles.searchInput}
            placeholder="Cari barcode / nama produk..."
            placeholderTextColor={Colors.textTertiary}
            value={searchQuery}
            onChangeText={handleSearch}
            accessible
            accessibilityLabel="Cari barcode atau nama produk"
          />
          <TouchableOpacity
            onPress={openScanner}
            accessible
            accessibilityRole="button"
            accessibilityLabel="Pindai barcode"
          >
            <Ionicons name="barcode-outline" size={24} color={Colors.primary} />
          </TouchableOpacity>
        </View>

        <TouchableOpacity
          style={{marginLeft: 12, marginRight: 4}}
          onPress={() => setShowHeldCartsModal(true)}
          accessible
          accessibilityRole="button"
          accessibilityLabel={heldCarts.length > 0 ? `Keranjang ditahan, ${heldCarts.length} keranjang` : 'Keranjang ditahan'}
        >
          <View>
            <Ionicons name="list-outline" size={28} color={Colors.primaryStart} />
            {heldCarts.length > 0 && (
              <View style={{position: 'absolute', top: -6, right: -6, backgroundColor: Colors.error, borderRadius: 10, minWidth: 18, height: 18, justifyContent: 'center', alignItems: 'center', borderWidth: 1.5, borderColor: '#FFF'}}>
                <Text style={{color: '#fff', fontSize: 10, fontWeight: 'bold'}}>{heldCarts.length}</Text>
              </View>
            )}
          </View>
        </TouchableOpacity>
      </View>

      {/* Categories Bar */}
      <View style={{ flexGrow: 0, paddingVertical: 12 }}>
        <ScrollView
          horizontal
          nestedScrollEnabled
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.categoriesScroll}
        >
          <TouchableOpacity
            style={[
              styles.categoryBadge,
              selectedCategory === null && styles.categoryBadgeActive,
            ]}
            onPress={() => handleCategorySelect(null)}
          >
            <Text
              style={[
                styles.categoryText,
                selectedCategory === null && styles.categoryTextActive,
              ]}
            >
              Semua
            </Text>
          </TouchableOpacity>
          {categories.map((cat) => (
            <TouchableOpacity
              key={cat.id}
              style={[
                styles.categoryBadge,
                selectedCategory === cat.id && styles.categoryBadgeActive,
              ]}
              onPress={() => handleCategorySelect(cat.id)}
            >
              <Text
                style={[
                  styles.categoryText,
                  selectedCategory === cat.id && styles.categoryTextActive,
                ]}
              >
                {cat.name}
              </Text>
            </TouchableOpacity>
          ))}
        </ScrollView>
      </View>

      {/* Products Grid */}
      {loadingProducts ? (
        <View style={styles.loadingBox}>
          <ActivityIndicator size="large" color={Colors.primary} />
        </View>
      ) : (
        <FlatList
          data={products}
          keyExtractor={(item) => item.id}
          numColumns={2}
          // UI-101: footer keranjang absolut (76px) menutupi baris produk
          // terakhir bila padding bawah hanya 8. 92px saat ada isi keranjang.
          contentContainerStyle={[styles.productsList, items.length > 0 && { paddingBottom: 92 }]}
          ListEmptyComponent={
            productsError ? (
              <View style={styles.productsEmptyBox}>
                <Ionicons name="cloud-offline-outline" size={48} color={Colors.textTertiary} />
                <Text style={styles.productsEmptyTitle}>Gagal memuat produk</Text>
                <Text style={styles.productsEmptyMessage}>Periksa koneksi internet, lalu coba lagi.</Text>
                <GradientButton
                  title="Muat Ulang"
                  onPress={() => loadProducts(searchQuery, selectedCategory as any, 1, true)}
                  size="sm"
                  style={{ marginTop: Spacing.md }}
                />
              </View>
            ) : (
              <View style={styles.productsEmptyBox}>
                <Ionicons name="cube-outline" size={48} color={Colors.textTertiary} />
                <Text style={styles.productsEmptyTitle}>Tidak ada produk</Text>
                <Text style={styles.productsEmptyMessage}>Coba kata kunci atau kategori lain.</Text>
              </View>
            )
          }
          renderItem={({ item }) => {
            const primaryUnit = item.productUnits?.find((pu) => pu.isPrimary) || item.productUnits?.[0];
            const imageUrl = item.productImages && item.productImages.length > 0 ? item.productImages[0].imageUrl : null;
            return (
              <View style={styles.productCardWrapper}>
                <GlassCard padding={12} blur={false} style={styles.productCard}>
                  <View style={styles.productIconBg}>
                    {imageUrl ? (
                      <Image
                        source={{ uri: imageUrl }}
                        style={styles.productImage}
                        resizeMode="cover"
                        accessible
                        accessibilityLabel={`Foto produk ${item.name}`}
                      />
                    ) : (
                      <Ionicons name="cube-outline" size={28} color="#FFFFFF" />
                    )}
                  </View>
                  <Text style={styles.productName} numberOfLines={1}>
                    {item.name}
                  </Text>
                  <Text style={styles.productCode} numberOfLines={1}>
                    {item.code}
                  </Text>
                  <Text style={styles.productPrice} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7}>
                    Rp {primaryUnit ? primaryUnit.sellPrice.toLocaleString('id-ID') : '0'}
                    <Text style={styles.unitNameText}>
                      /{primaryUnit?.unit?.name || 'unit'}
                    </Text>
                  </Text>
                  <Text
                    style={[
                      styles.productStock,
                      item.currentStock <= item.minStock && { color: Colors.error },
                    ]}
                  >
                    Stok: {item.currentStock}
                  </Text>

                  <TouchableOpacity
                    style={styles.addButton}
                    onPress={() => triggerAddItem(item)}
                    accessible
                    accessibilityRole="button"
                    accessibilityLabel={`Tambah ${item.name} ke keranjang`}
                  >
                    <Ionicons name="add" size={20} color="#FFFFFF" />
                    <Text style={styles.addButtonText}>Tambah</Text>
                  </TouchableOpacity>
                </GlassCard>
              </View>
            );
          }}
          onEndReached={loadMore}
          onEndReachedThreshold={0.5}
          removeClippedSubviews={true}
          initialNumToRender={10}
          maxToRenderPerBatch={8}
          windowSize={5}
          ListFooterComponent={
            loadingMore ? (
              <ActivityIndicator size="small" color={Colors.primary} style={{ padding: 16 }} />
            ) : null
          }
        />
      )}

      {/* Footer Cart Bar (Sticky Bottom) */}
      {items.length > 0 && (
        <View style={styles.cartFooter}>
          <View style={styles.cartFooterLeft}>
            <View style={styles.cartIconWrapper}>
              <Ionicons name="cart-outline" size={24} color="#FFFFFF" />
              <View style={styles.cartBadgeCount}>
                <Text style={styles.cartBadgeCountText}>{items.length}</Text>
              </View>
            </View>
            <View>
              <Text style={styles.cartFooterLabel}>Total Pembayaran</Text>
              <Text style={styles.cartFooterTotal} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7}>
                Rp {calculation.grandTotal.toLocaleString('id-ID')}
              </Text>
            </View>
          </View>
          <View style={{flexDirection: 'row', gap: 8}}>
            <TouchableOpacity
              style={[styles.cartFooterButton, {backgroundColor: Colors.warning, paddingHorizontal: 12}]}
              onPress={() => {
                holdCart();
                AppToast.success('Tersimpan', 'Keranjang disimpan sementara.');
              }}
              accessible
              accessibilityRole="button"
              accessibilityLabel="Simpan keranjang sementara"
            >
              <Ionicons name="pause-outline" size={20} color="#FFFFFF" />
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.cartFooterButton}
              onPress={() => setShowCartModal(true)}
              accessible
              accessibilityRole="button"
              accessibilityLabel="Tinjau keranjang"
            >
              <Text style={styles.cartFooterButtonText}>Tinjau</Text>
              <Ionicons name="chevron-forward" size={18} color="#FFFFFF" />
            </TouchableOpacity>
          </View>
        </View>
      )}

      {/* --- UNIT SELECTION MODAL --- */}
      <Modal visible={showUnitModal} transparent animationType="fade" onRequestClose={() => { setShowUnitModal(false); setActiveProductForUnit(null); }}>
        {/* UI-007 (kat. A): tap area gelap menutup modal pilih satuan.
            Modal form (tambah pelanggan) sengaja TIDAK ditutup tap backdrop
            supaya ketikan tidak hilang karena ketukan tak sengaja. */}
        <TouchableWithoutFeedback onPress={() => { setShowUnitModal(false); setActiveProductForUnit(null); }}>
          <View style={styles.modalOverlay}>
            <TouchableWithoutFeedback>
              <GlassCard padding={24} intensity={70} style={styles.unitModalCard}>
                <Text style={styles.modalTitle}>Pilih Satuan</Text>
                <Text style={styles.modalSubtitle}>
                  Pilih satuan penjualan untuk produk {activeProductForUnit?.name}
                </Text>
                <ScrollView style={{ maxHeight: 320 }} contentContainerStyle={{ flexGrow: 1 }}>
                  {activeProductForUnit?.productUnits?.map((pu) => (
                    <TouchableOpacity
                      key={pu.id}
                      style={styles.unitItem}
                      onPress={() => handleSelectUnitAndAdd(pu.unitId)}
                    >
                      <Text style={styles.unitItemName}>{pu.unit?.name}</Text>
                      <Text style={styles.unitItemPrice}>
                        Rp {pu.sellPrice.toLocaleString('id-ID')}
                      </Text>
                    </TouchableOpacity>
                  ))}
                </ScrollView>
                <GradientButton
                  title="Batal"
                  onPress={() => {
                    setShowUnitModal(false);
                    setActiveProductForUnit(null);
                  }}
                  variant="outline"
                  fullWidth
                  style={styles.modalCancelBtn}
                />
              </GlassCard>
            </TouchableWithoutFeedback>
          </View>
        </TouchableWithoutFeedback>
      </Modal>


      {/* --- HELD CARTS MODAL --- */}
      <Modal visible={showHeldCartsModal} transparent animationType="slide" onRequestClose={() => setShowHeldCartsModal(false)}>
        <View style={styles.modalOverlay}>
          <View style={[styles.modalContent, { maxHeight: '80%' }]}>
            <View style={styles.modalHeader}>
              <TouchableOpacity
                onPress={() => setShowHeldCartsModal(false)}
                hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                accessible
                accessibilityRole="button"
                accessibilityLabel="Tutup keranjang tersimpan"
              >
                <Ionicons name="close" size={24} color={Colors.textPrimary} />
              </TouchableOpacity>
              <Text style={styles.modalHeaderTitle}>Keranjang Tersimpan (Hold)</Text>
              <View style={{ width: 24 }} />
            </View>

            <ScrollView style={{ flex: 1, padding: 16 }} contentContainerStyle={{ flexGrow: 1, paddingBottom: 24 }}>
              {heldCarts.length === 0 ? (
                <View style={{ alignItems: 'center', marginTop: 40 }}>
                  <Ionicons name="cube-outline" size={48} color={Colors.textTertiary} />
                  <Text style={{ marginTop: 12, color: Colors.textSecondary, fontSize: FontSize.sm }}>
                    Belum ada keranjang yang disimpan.
                  </Text>
                </View>
              ) : (
                heldCarts.map((hc) => {
                  const cust = customers.find(c => c.id === hc.selectedCustomerId);
                  const totalItems = hc.items.reduce((acc, item) => acc + item.quantity, 0);
                  const grandTotal = hc.items.reduce((acc, item) => acc + (item.unitPrice * item.quantity) - item.discount, 0) - hc.discount;

                  return (
                    <GlassCard key={hc.id} padding={16} blur={false} style={{ marginBottom: 12 }}>
                      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                        <View style={{ flex: 1 }}>
                          <Text style={{ fontSize: FontSize.sm, fontWeight: 'bold', color: Colors.textPrimary }}>
                            {cust ? cust.name : 'Pelanggan Umum'}
                          </Text>
                          <Text style={{ fontSize: FontSize.xs, color: Colors.textTertiary, marginTop: 4 }}>
                            {new Date(hc.timestamp).toLocaleTimeString('id-ID')} • {totalItems} Produk
                          </Text>
                          <Text style={{ fontSize: FontSize.sm, color: Colors.primaryStart, fontWeight: 'bold', marginTop: 4 }}>
                            Rp {Math.max(0, grandTotal).toLocaleString('id-ID')}
                          </Text>
                        </View>
                        <View style={{ flexDirection: 'row', gap: 8 }}>
                          <TouchableOpacity
                            style={{ backgroundColor: Colors.error + '20', padding: 10, borderRadius: 8 }}
                            onPress={() => {
                              // UI-109 (kat. C): keranjang yang ditahan bisa
                              // berisi puluhan item — hapus harus dikonfirmasi.
                              Alert.alert(
                                'Hapus Keranjang Tersimpan?',
                                `Keranjang ${cust ? cust.name : 'Pelanggan Umum'} (${totalItems} produk, Rp ${Math.max(0, grandTotal).toLocaleString('id-ID')}) akan dihapus permanen.`,
                                [
                                  { text: 'Batal', style: 'cancel' },
                                  { text: 'Hapus', style: 'destructive', onPress: () => removeHeldCart(hc.id) },
                                ],
                              );
                            }}
                            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                            accessible
                            accessibilityRole="button"
                            accessibilityLabel={`Hapus keranjang tersimpan ${cust ? cust.name : 'Pelanggan Umum'}`}
                          >
                            <Ionicons name="trash" size={18} color={Colors.error} />
                          </TouchableOpacity>
                          <TouchableOpacity
                            style={{ backgroundColor: Colors.primaryStart, padding: 10, borderRadius: 8, flexDirection: 'row', alignItems: 'center' }}
                            onPress={() => {
                              resumeCart(hc.id);
                              setShowHeldCartsModal(false);
                              AppToast.success('Dipanggil', 'Keranjang berhasil dipanggil.');
                            }}
                            accessible
                            accessibilityRole="button"
                            accessibilityLabel={`Panggil kembali keranjang ${cust ? cust.name : 'Pelanggan Umum'}`}
                          >
                            <Ionicons name="play" size={18} color="#FFFFFF" />
                          </TouchableOpacity>
                        </View>
                      </View>
                    </GlassCard>
                  );
                })
              )}
            </ScrollView>
          </View>
        </View>
      </Modal>

      {/* --- CART REVIEW MODAL --- */}
      <Modal visible={showCartModal} animationType="slide" onRequestClose={() => setShowCartModal(false)}>
        <SafeAreaView style={styles.fullModalContainer}>
          {/* UI-005: isi modal keranjang dulu tanpa KeyboardAvoidingView —
              keyboard bisa menutupi kartu kalkulasi + tombol Lanjutkan saat
              mengisi Qty/Diskon di baris bawah. */}
          <KeyboardAvoidingView
            behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
            style={{ flex: 1 }}
          >
          {/* Header */}
          <View style={styles.modalHeader}>
            <TouchableOpacity
              onPress={() => setShowCartModal(false)}
              hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
              accessible
              accessibilityRole="button"
              accessibilityLabel="Kembali ke kasir"
            >
              <Ionicons name="arrow-back" size={24} color={Colors.textPrimary} />
            </TouchableOpacity>
            <Text style={styles.modalHeaderTitle}>Detail Keranjang</Text>
            <TouchableOpacity
              onPress={() => {
                // UI-109 (kat. C): satu ketukan tak sengaja mengosongkan
                // seluruh keranjang — harus dikonfirmasi.
                Alert.alert(
                  'Kosongkan Keranjang?',
                  'Semua item di keranjang akan dihapus.',
                  [
                    { text: 'Batal', style: 'cancel' },
                    { text: 'Kosongkan', style: 'destructive', onPress: clearCart },
                  ],
                );
              }}
              hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
              accessible
              accessibilityRole="button"
              accessibilityLabel="Kosongkan keranjang"
            >
              <Text style={styles.clearCartText}>Kosongkan</Text>
            </TouchableOpacity>
          </View>

          {/* Customer Selector Card */}
          <View style={styles.customerSelectorCard}>
            <View style={{flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: Spacing.sm}}>
              <Text style={[styles.customerLabel, {marginBottom: 0}]}>Pelanggan</Text>
              <TouchableOpacity onPress={() => setShowAddCustomer(true)}>
                <Text style={{color: Colors.primary, fontSize: FontSize.xs, fontWeight: 'bold'}}>+ Tambah</Text>
              </TouchableOpacity>
            </View>
            <TextInput
              style={{
                backgroundColor: Colors.surface,
                borderWidth: 1,
                borderColor: Colors.border,
                borderRadius: BorderRadius.md,
                height: 40,
                paddingHorizontal: 12,
                color: Colors.textPrimary,
                marginBottom: Spacing.sm
              }}
              placeholder="Cari pelanggan..."
              placeholderTextColor={Colors.textTertiary}
              value={customerSearch}
              onChangeText={setCustomerSearch}
            />
            <View style={styles.pickerWrapper}>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.pickerScroll}>
                {customers.filter(c => c.name.toLowerCase().includes(customerSearch.toLowerCase())).map((cust) => (
                  <TouchableOpacity
                    key={cust.id}
                    style={[
                      styles.pickerOption,
                      selectedCustomerId === cust.id && styles.pickerOptionActive,
                    ]}
                    onPress={() => setCustomer(cust.id)}
                  >
                    <Ionicons
                      name="person-outline"
                      size={14}
                      color={selectedCustomerId === cust.id ? '#FFFFFF' : Colors.textSecondary}
                    />
                    <Text
                      style={[
                        styles.pickerOptionText,
                        selectedCustomerId === cust.id && styles.pickerOptionTextActive,
                      ]}
                    >
                      {cust.name} ({cust.type})
                    </Text>
                  </TouchableOpacity>
                ))}
              </ScrollView>
            </View>

            {/* Pemilih Sales — transaksi ini dari sales siapa (PKG-D,
                perbaikan 7 item #5). Opsional, default "Tanpa Sales".
                Dicatat internal saja, TIDAK PERNAH dicetak di invoice/struk. */}
            <View style={{ marginTop: Spacing.sm }}>
              <Text style={[styles.customerLabel, { marginBottom: Spacing.xs }]}>Sales</Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.pickerScroll}>
                <TouchableOpacity
                  style={[
                    styles.pickerOption,
                    !selectedSalesmanId && styles.pickerOptionActive,
                  ]}
                  onPress={() => setSelectedSalesmanId(null)}
                >
                  <Text
                    style={[
                      styles.pickerOptionText,
                      !selectedSalesmanId && styles.pickerOptionTextActive,
                    ]}
                  >
                    Tanpa Sales
                  </Text>
                </TouchableOpacity>
                {salesmen.map((s) => (
                  <TouchableOpacity
                    key={s.id}
                    style={[
                      styles.pickerOption,
                      selectedSalesmanId === s.id && styles.pickerOptionActive,
                    ]}
                    onPress={() => setSelectedSalesmanId(s.id)}
                  >
                    <Ionicons
                      name="person-outline"
                      size={14}
                      color={selectedSalesmanId === s.id ? '#FFFFFF' : Colors.textSecondary}
                    />
                    <Text
                      style={[
                        styles.pickerOptionText,
                        selectedSalesmanId === s.id && styles.pickerOptionTextActive,
                      ]}
                    >
                      {s.name}
                    </Text>
                  </TouchableOpacity>
                ))}
              </ScrollView>
            </View>
          </View>

          {/* Cart Items List */}
          <FlatList
            removeClippedSubviews={true}
            initialNumToRender={15}
            maxToRenderPerBatch={10}
            windowSize={5}
            data={items}
            keyExtractor={(item) => item.id}
            style={{ flex: 1 }}
            contentContainerStyle={[styles.cartList, { flexGrow: 1 }]}
            renderItem={({ item }) => (
              <GlassCard padding={12} blur={false} style={styles.cartCardItem}>
                <View style={styles.cartItemTop}>
                  <View style={styles.cartItemHeader}>
                    <Text style={styles.cartItemName}>{item.productName}</Text>
                    <Text style={styles.cartItemCode}>{item.productCode}</Text>
                  </View>
                  <TouchableOpacity
                    onPress={() => removeItem(item.id)}
                    hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                    accessible
                    accessibilityRole="button"
                    accessibilityLabel={`Hapus ${item.productName} dari keranjang`}
                  >
                    <Ionicons name="trash-outline" size={20} color={Colors.error} />
                  </TouchableOpacity>
                </View>

                {/* Satuan & Qty Row */}
                <View style={styles.cartItemControls}>
                  <View style={styles.unitSelector}>
                    {item.availableUnits.map((unit) => (
                      <TouchableOpacity
                        key={unit.unitId}
                        style={[
                          styles.cartUnitBadge,
                          item.unitId === unit.unitId && styles.cartUnitBadgeActive,
                        ]}
                        onPress={() => updateItemUnit(item.id, unit.unitId)}
                        hitSlop={{ top: 8, bottom: 8, left: 4, right: 4 }}
                        accessible
                        accessibilityRole="button"
                        accessibilityLabel={`Satuan ${unit.unitName} untuk ${item.productName}`}
                      >
                        <Text
                          style={[
                            styles.cartUnitText,
                            item.unitId === unit.unitId && styles.cartUnitTextActive,
                          ]}
                        >
                          {unit.unitName}
                        </Text>
                      </TouchableOpacity>
                    ))}
                  </View>

                  <View style={styles.qtyContainer}>
                    <TouchableOpacity
                      style={styles.qtyBtn}
                      onPress={() => updateQuantity(item.id, item.quantity - 1)}
                      hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
                      accessible
                      accessibilityRole="button"
                      accessibilityLabel={`Kurangi jumlah ${item.productName}`}
                    >
                      <Ionicons name="remove" size={16} color="#FFFFFF" />
                    </TouchableOpacity>
                    <TextInput
                      style={styles.qtyInput}
                      keyboardType="numeric"
                      value={String(item.quantity)}
                      accessibilityLabel={`Jumlah ${item.productName}`}
                      onChangeText={(val) => {
                        // Ronde 3 (M-01): JANGAN parseInt setelah membuang
                        // titik — "1.5" jadi 15. Pakai parser id-ID; pecahan
                        // ditolak (server hanya terima qty bulat) dengan pesan.
                        if (val === '') return;
                        const num = parseQuantity(val);
                        if (num === null) return;
                        if (!Number.isInteger(num)) {
                          AppToast.info('Perhatian', 'Kuantitas harus bilangan bulat (mis. 1, bukan 1,5).');
                          return;
                        }
                        updateQuantity(item.id, num);
                      }}
                      onBlur={() => {
                        if (!item.quantity || item.quantity <= 0) {
                          updateQuantity(item.id, 1);
                        }
                      }}
                    />
                    <TouchableOpacity
                      style={styles.qtyBtn}
                      onPress={() => updateQuantity(item.id, item.quantity + 1)}
                      hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
                      accessible
                      accessibilityRole="button"
                      accessibilityLabel={`Tambah jumlah ${item.productName}`}
                    >
                      <Ionicons name="add" size={16} color="#FFFFFF" />
                    </TouchableOpacity>
                  </View>
                </View>

                {/* Diskon per Item */}
                <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: Spacing.sm, paddingTop: Spacing.sm, borderTopWidth: 1, borderColor: Colors.border }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                    <Ionicons name="pricetag-outline" size={14} color={Colors.textTertiary} />
                    <Text style={{ fontSize: 11, color: Colors.textSecondary }}>Diskon Item (Rp):</Text>
                  </View>
                  <TextInput
                    style={{
                      backgroundColor: Colors.surface,
                      borderWidth: 1,
                      borderColor: Colors.border,
                      borderRadius: BorderRadius.sm,
                      height: 36,
                      flex: 1,
                      marginLeft: 12,
                      color: Colors.textPrimary,
                      textAlign: 'right',
                      paddingHorizontal: Spacing.sm,
                      fontSize: FontSize.sm,
                      fontWeight: 'bold',
                    }}
                    keyboardType="numeric"
                    placeholder="0"
                    placeholderTextColor={Colors.textTertiary}
                    value={item.discount > 0 ? String(item.discount) : ''}
                    onChangeText={(val) => {
                      // Ronde 3 (M-02): "100.000" = Rp 100.000, bukan Rp 100.
                      if (val === '') {
                        updateItemDiscount(item.id, 0);
                        return;
                      }
                      const n = parseRupiah(val);
                      if (n === null) return;
                      updateItemDiscount(item.id, n);
                    }}
                  />
                </View>

                {/* Harga & Diskon Item */}
                <View style={styles.cartItemPriceRow}>
                  <Text style={styles.cartItemUnitPrice}>
                    Rp {item.unitPrice.toLocaleString('id-ID')} / {item.unitName}
                  </Text>
                  <Text style={styles.cartItemSubtotal}>
                    Rp {item.subtotal.toLocaleString('id-ID')}
                  </Text>
                </View>
              </GlassCard>
            )}
          />

          {/* Calculation Bottom Card */}
          <GlassCard padding={20} style={styles.calculationCard} noBorder>
            <View style={styles.calcRow}>
              <Text style={styles.calcLabel}>Subtotal</Text>
              <Text style={styles.calcValue}>Rp {calculation.subtotal.toLocaleString('id-ID')}</Text>
            </View>
            <View style={styles.calcRow}>
              <Text style={styles.calcLabel}>Diskon Pelanggan</Text>
              <TextInput
                style={styles.discountInput}
                keyboardType="numeric"
                placeholder="0"
                placeholderTextColor={Colors.textTertiary}
                value={String(discount || '')}
                onChangeText={(text) => {
                  // Ronde 3 (M-02): "100.000" = Rp 100.000, bukan Rp 100.
                  if (text === '') {
                    setDiscount(0);
                    return;
                  }
                  const n = parseRupiah(text);
                  if (n === null) return;
                  setDiscount(n);
                }}
              />
            </View>
            <View style={[styles.calcRow, styles.grandTotalRow]}>
              <Text style={styles.grandTotalLabel}>Total Akhir</Text>
              <Text style={styles.grandTotalValue}>
                Rp {calculation.grandTotal.toLocaleString('id-ID')}
              </Text>
            </View>

            <GradientButton
              title="Lanjutkan Pembayaran"
              onPress={() => setShowCheckoutModal(true)}
              variant="success"
              fullWidth
              style={styles.checkoutBtn}
            />
          </GlassCard>
          </KeyboardAvoidingView>
        </SafeAreaView>
      </Modal>

      {/* --- PAYMENT / CHECKOUT MODAL --- */}
      <Modal visible={showCheckoutModal} animationType="slide" onRequestClose={() => setShowCheckoutModal(false)}>
        <SafeAreaView style={styles.fullModalContainer}>
          <KeyboardAvoidingView
            behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
            style={{ flex: 1 }}
          >
          {/* Header */}
          <View style={styles.modalHeader}>
            <TouchableOpacity onPress={() => setShowCheckoutModal(false)}>
              <Ionicons name="arrow-back" size={24} color={Colors.textPrimary} />
            </TouchableOpacity>
            <Text style={styles.modalHeaderTitle}>Selesaikan Transaksi</Text>
            <TouchableOpacity onPress={() => setShowCheckoutModal(false)} style={{ paddingVertical: 4, paddingHorizontal: 8 }}>
              <Text style={{ color: Colors.error, fontWeight: 'bold', fontSize: FontSize.sm }}>Batal</Text>
            </TouchableOpacity>
          </View>

          <ScrollView style={{ flex: 1 }} contentContainerStyle={[styles.checkoutContent, { flexGrow: 1 }]}>
            {/* Total Summary */}
            <GlassCard padding={20} style={styles.paymentSummary}>
              <Text style={styles.summaryLabel}>GRAND TOTAL</Text>
              <Text style={styles.summaryValue} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.6}>
                Rp {calculation.grandTotal.toLocaleString('id-ID')}
              </Text>
            </GlassCard>

            {/* Payment Method Selector */}
            <Text style={styles.sectionLabel}>Metode Pembayaran</Text>
            <View style={styles.methodGrid}>
              {[
                { type: 'CASH', label: 'Tunai', icon: 'cash-outline' },
                // UI-007: 'logo-usd' diganti 'swap-horizontal-outline'
                // supaya konsisten dengan getPaymentMethodIcon.
                { type: 'TRANSFER', label: 'Transfer', icon: 'swap-horizontal-outline' },
                { type: 'QRIS', label: 'QRIS', icon: 'qr-code-outline' },
                // UI-105: DEBIT_CARD dulu hilang dari grid padahal backend
                // mengenalnya — kasir tidak bisa mencatat Kartu Debit.
                { type: 'DEBIT_CARD', label: 'Kartu Debit', icon: 'card-outline' },
                { type: 'CREDIT', label: 'Piutang', icon: 'calendar-outline' },
              ].map((m) => (
                <TouchableOpacity
                  key={m.type}
                  style={[
                    styles.methodCard,
                    paymentMethod === m.type && styles.methodCardActive,
                  ]}
                  accessible
                  accessibilityRole="button"
                  accessibilityLabel={`Bayar ${m.label}`}
                  onPress={() => {
                    // QA fix M-29: jangan biarkan Piutang dipilih untuk UMUM.
                    if (m.type === 'CREDIT') {
                      const cust = customers.find((c) => c.id === selectedCustomerId);
                      if (cust?.type === 'UMUM' || (cust?.name || '').toUpperCase() === 'UMUM') {
                        AppToast.info('Perhatian', 'Piutang tidak bisa untuk pelanggan UMUM. Pilih pelanggan terdaftar dulu.');
                        return;
                      }
                    }
                    // UI-011 (kat. C): nominal bayar/DP dari metode lama
                    // tidak boleh terbawa ke metode baru (mis. tunai
                    // Rp 100.000 jadi DP piutang).
                    setPaidAmount('');
                    setPaymentMethod(m.type as PaymentMethod);
                  }}
                >
                  <Ionicons
                    name={m.icon as any}
                    size={22}
                    color={paymentMethod === m.type ? '#FFFFFF' : Colors.textSecondary}
                  />
                  <Text
                    style={[
                      styles.methodCardLabel,
                      paymentMethod === m.type && styles.methodCardLabelActive,
                    ]}
                  >
                    {m.label}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>

            {/* Paid Amount Input (only for Cash) */}
            {paymentMethod === 'CASH' && (
              <View style={styles.cashInputContainer}>
                <Text style={styles.cashLabel}>Jumlah Uang Diterima (Rp)</Text>
                <TextInput
                  style={styles.cashInput}
                  keyboardType="numeric"
                  placeholder="Masukkan jumlah bayar"
                  placeholderTextColor={Colors.textTertiary}
                  value={paidAmount}
                  onChangeText={setPaidAmount}
                  autoFocus
                />

                {/* Quick money buttons */}
                <View style={styles.quickCashContainer}>
                  {/* WS-2 (paket ke-5): key memakai indeks — sebelumnya key =
                      nilai uangnya, jadi duplikat saat grandTotal sama dengan
                      50rb/100rb/200rb (peringatan React + rekonsiliasi salah). */}
                  {[calculation.grandTotal, 50000, 100000, 200000].map((cash, idx) => (
                    <TouchableOpacity
                      key={`cash-${idx}-${cash}`}
                      style={styles.quickCashBtn}
                      onPress={() => setPaidAmount(String(cash))}
                    >
                      <Text style={styles.quickCashText}>
                        {cash === calculation.grandTotal ? 'Uang Pas' : cash.toLocaleString('id-ID')}
                      </Text>
                    </TouchableOpacity>
                  ))}
                </View>

                {/* Change Calculation */}
                {(parseRupiah(paidAmount) ?? 0) >= calculation.grandTotal && (
                  <View style={styles.changeCard}>
                    <Text style={styles.changeLabel}>Uang Kembalian</Text>
                    <Text style={styles.changeValue}>
                      Rp {((parseRupiah(paidAmount) ?? 0) - calculation.grandTotal).toLocaleString('id-ID')}
                    </Text>
                  </View>
                )}
              </View>
            )}

            {/* DP Input (only for Credit/Piutang) */}
            {paymentMethod === 'CREDIT' && (
              <View style={styles.cashInputContainer}>
                <Text style={styles.cashLabel}>Uang Muka / Down Payment (DP) (Rp)</Text>
                <TextInput
                  style={styles.cashInput}
                  keyboardType="numeric"
                  placeholder="Masukkan jumlah DP (Kosongkan jika Rp 0)"
                  placeholderTextColor={Colors.textTertiary}
                  value={paidAmount}
                  onChangeText={setPaidAmount}
                />

                {/* Quick DP buttons */}
                <View style={styles.quickCashContainer}>
                  {/* WS-2 (paket ke-5): key memakai indeks — nilai DP bisa
                      sama (mis. grandTotal kecil → 10%/25%/50% sama dengan 0). */}
                  {[0, Math.floor(calculation.grandTotal * 0.1), Math.floor(calculation.grandTotal * 0.25), Math.floor(calculation.grandTotal * 0.5)].map((cash, idx) => (
                    <TouchableOpacity
                      key={`dp-${idx}-${cash}`}
                      style={styles.quickCashBtn}
                      onPress={() => setPaidAmount(String(cash))}
                    >
                      <Text style={styles.quickCashText}>
                        {cash === 0 ? 'Tanpa DP' : `DP ${cash.toLocaleString('id-ID')}`}
                      </Text>
                    </TouchableOpacity>
                  ))}
                </View>

                {/* Sisa Piutang Calculation */}
                <View style={styles.changeCard}>
                  <Text style={styles.changeLabel}>Sisa Piutang (Utang Pelanggan)</Text>
                  <Text style={[styles.changeValue, { color: Colors.error }]}>
                    Rp {Math.max(0, calculation.grandTotal - (parseRupiah(paidAmount) ?? 0)).toLocaleString('id-ID')}
                  </Text>
                </View>
              </View>
            )}

            {/* Bukti Transfer / QRIS / Kartu Debit */}
            {(paymentMethod === 'TRANSFER' || paymentMethod === 'QRIS' || paymentMethod === 'DEBIT_CARD') && (
              <View style={{ marginVertical: Spacing.sm }}>
                <ProofImageUploader
                  label="Foto Bukti Transfer / QRIS"
                  sublabel="Foto struk ATM, screenshot m-Banking, atau struk QRIS (Kamera langsung)"
                  imageUrl={paymentProofUrl}
                  onImageUploaded={setPaymentProofUrl}
                  folder="proofs_payment"
                />
              </View>
            )}

            {/* Notes input */}
            <View style={styles.notesContainer}>
              <Text style={styles.notesLabel}>Catatan Transaksi</Text>
              <TextInput
                style={styles.notesInput}
                placeholder="Tambahkan catatan khusus..."
                placeholderTextColor={Colors.textTertiary}
                value={notes}
                onChangeText={setNotes}
                multiline
              />
            </View>
          </ScrollView>

          {/* Sticky checkout btn */}
          <View style={styles.stickyPayBtnContainer}>
            <GradientButton
              title="Konfirmasi Pembayaran"
              onPress={handleCheckoutSubmit}
              loading={processingCheckout}
              variant="success"
              fullWidth
            />
            <TouchableOpacity
              onPress={() => setShowCheckoutModal(false)}
              disabled={processingCheckout}
              style={styles.modalCancelRowBtn}
            >
              <Ionicons name="close-circle-outline" size={16} color={Colors.textSecondary} />
              <Text style={styles.modalCancelRowText}>Batal / Kembali ke Keranjang</Text>
            </TouchableOpacity>
          </View>
          </KeyboardAvoidingView>
        </SafeAreaView>
      </Modal>

      {/* --- ADD CUSTOMER MODAL --- */}
      <Modal visible={showAddCustomer} transparent animationType="fade" onRequestClose={() => setShowAddCustomer(false)}>
        <View style={styles.modalOverlay}>
          <GlassCard padding={24} intensity={70} style={styles.unitModalCard}>
            <Text style={styles.modalTitle}>Tambah Pelanggan</Text>
            
            <View style={{marginTop: Spacing.xl, gap: Spacing.md}}>
              <View>
                <Text style={styles.modalLabel}>Nama Pelanggan *</Text>
                <TextInput
                  style={styles.modalInput}
                  placeholder="Masukkan nama"
                  placeholderTextColor={Colors.textTertiary}
                  value={newCustomerName}
                  onChangeText={setNewCustomerName}
                />
              </View>
              <View>
                <Text style={styles.modalLabel}>No HP</Text>
                <TextInput
                  style={styles.modalInput}
                  placeholder="Masukkan No HP"
                  placeholderTextColor={Colors.textTertiary}
                  value={newCustomerPhone}
                  onChangeText={setNewCustomerPhone}
                  keyboardType="phone-pad"
                />
              </View>
            </View>

            <View style={{marginTop: Spacing.xl, gap: Spacing.sm}}>
              <GradientButton
                title="Simpan Pelanggan"
                onPress={handleSaveCustomer}
                loading={savingCustomer}
                variant="primary"
                fullWidth
              />
              <GradientButton
                title="Batal"
                onPress={() => setShowAddCustomer(false)}
                variant="outline"
                fullWidth
              />
            </View>
          </GlassCard>
        </View>
      </Modal>

      {/* --- CHECKOUT SUCCESS MODAL --- */}
      <Modal visible={showSuccessModal} transparent animationType="fade" onRequestClose={() => { setShowSuccessModal(false); setCreatedSale(null); }}>
        <View style={styles.modalOverlay}>
          <View style={[styles.successModalCard, { padding: 24, borderRadius: BorderRadius.xl }]}>
            <View style={styles.successIconWrapper}>
              <Ionicons name="checkmark-circle" size={56} color={Colors.success} />
            </View>
            
            <Text style={styles.successTitle}>Transaksi Berhasil!</Text>
            <Text style={styles.successSubtitle}>
              Invoice: {createdSale?.invoiceNumber}
            </Text>
            
            {createdSale?.changeAmount > 0 && (
               <View style={styles.changeDisplayBox}>
                 <Text style={styles.changeDisplayLabel}>UANG KEMBALIAN</Text>
                 <Text style={styles.changeDisplayVal}>
                   Rp {createdSale.changeAmount.toLocaleString('id-ID')}
                 </Text>
               </View>
            )}

            <View style={{ marginTop: Spacing.xl, gap: Spacing.md, width: '100%' }}>
              {/* Ronde 3 (M-11): bila detail gagal dimuat, tombol cetak/
                  bagikan mati — beri tombol muat ulang supaya tidak buntu. */}
              {saleDetailError && !(createdSale?.saleItems?.length) && (
                <GradientButton
                  title="Muat Ulang Detail Struk"
                  onPress={() => createdSale && loadSaleDetail(createdSale.id)}
                  variant="primary"
                  fullWidth
                  icon={<Ionicons name="refresh-outline" size={20} color="#FFFFFF" />}
                />
              )}
              <GradientButton
                title={isSaleDetailLoading ? 'Memuat Detail Struk...' : 'Cetak Struk / PDF'}
                onPress={() => createdSale && printInvoice(createdSale)}
                variant="success"
                fullWidth
                loading={isSaleDetailLoading}
                disabled={isSaleDetailLoading || !(createdSale?.saleItems?.length)}
                icon={<Ionicons name="print-outline" size={20} color="#FFFFFF" />}
              />
              <GradientButton
                title={isSaleDetailLoading ? 'Memuat Detail Struk...' : 'Bagikan PDF'}
                onPress={() => createdSale && shareInvoicePdf(createdSale)}
                variant="primary"
                fullWidth
                loading={isSaleDetailLoading}
                disabled={isSaleDetailLoading || !(createdSale?.saleItems?.length)}
                icon={<Ionicons name="share-social-outline" size={20} color="#FFFFFF" />}
              />
              <GradientButton
                title="Selesai & Transaksi Baru"
                onPress={() => {
                  setShowSuccessModal(false);
                  setCreatedSale(null);
                }}
                variant="outline"
                fullWidth
              />
            </View>
          </View>
        </View>
      </Modal>

      {/* --- BARCODE SCANNER MODAL --- */}
      <Modal visible={showScanner} transparent animationType="slide" onRequestClose={() => setShowScanner(false)}>
        <SafeAreaView style={styles.fullModalContainer}>
          <View style={styles.modalHeader}>
            <TouchableOpacity onPress={() => setShowScanner(false)}>
              <Ionicons name="arrow-back" size={24} color={Colors.textPrimary} />
            </TouchableOpacity>
            <Text style={styles.modalHeaderTitle}>Scan Barcode</Text>
            <View style={{ width: 24 }} />
          </View>
          <View style={{flex: 1, backgroundColor: '#000'}}>
             <CameraView
                onBarcodeScanned={scanned ? undefined : handleBarcodeScanned}
                barcodeScannerSettings={{
                  barcodeTypes: ["qr", "ean13", "ean8", "code128", "code39", "upc_a", "upc_e"],
                }}
                style={StyleSheet.absoluteFillObject}
              />
              <View style={styles.scannerOverlay}>
                <View style={styles.scannerFrame} />
                <Text style={styles.scannerText}>Arahkan barcode produk ke dalam kotak</Text>
              </View>
          </View>
        </SafeAreaView>
      </Modal>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: 'transparent',  // WS-6: tembus ke AppBackground app-wide
  },
  header: {
    padding: Spacing.lg,
    backgroundColor: Colors.surface,
    borderBottomWidth: 1,
    borderColor: Colors.border,
    gap: Spacing.md,
    // shadow iOS
    shadowColor: '#64748B',  // WS-9: abu netral, dulu ungu #6C63FF
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.06,
    shadowRadius: 8,
    elevation: 2,
  },
  searchWrapper: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: Colors.glass,
    borderRadius: BorderRadius.md,
    borderWidth: 1,
    borderColor: Colors.glassBorder,
    height: 48,
    paddingHorizontal: Spacing.md,
    gap: Spacing.sm,
  },
  searchInput: {
    flex: 1,
    color: Colors.textPrimary,
    fontSize: FontSize.md,
  },
  categoriesScroll: {
    gap: Spacing.sm,
  },
  categoryBadge: {
    paddingHorizontal: Spacing.md,
    paddingVertical: 10,
    borderRadius: BorderRadius.full,
    backgroundColor: Colors.glass,
    borderWidth: 1,
    borderColor: Colors.glassBorder,
  },
  categoryBadgeActive: {
    backgroundColor: Colors.primary,
    borderColor: Colors.primary,
  },
  categoryText: {
    fontSize: FontSize.xs,
    fontWeight: FontWeight.medium,
    color: Colors.textSecondary,
  },
  categoryTextActive: {
    color: '#FFFFFF',
    fontWeight: FontWeight.bold,
  },
  loadingBox: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  // UI-120: empty state grid produk (gagal muat / tidak ada produk).
  productsEmptyBox: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: Spacing['4xl'],
    paddingHorizontal: Spacing.xl,
    gap: Spacing.sm,
  },
  productsEmptyTitle: {
    fontSize: FontSize.md,
    fontWeight: FontWeight.bold,
    color: Colors.textPrimary,
    textAlign: 'center',
  },
  productsEmptyMessage: {
    fontSize: FontSize.sm,
    color: Colors.textTertiary,
    textAlign: 'center',
  },
  productsList: {
    padding: Spacing.sm,
  },
  productCardWrapper: {
    flex: 1,
    padding: Spacing.xs,
  },
  productCard: {
    // UI-008: tinggi tetap 230 + harga tanpa numberOfLines membuat harga
    // besar meluber keluar kartu. minHeight membiarkan kartu tumbuh.
    minHeight: 230,
    justifyContent: 'space-between',
  },
  productIconBg: {
    width: 48,
    height: 48,
    borderRadius: BorderRadius.md,
    backgroundColor: Colors.primary + '14',  // WS-9: merah merek lembut, dulu ungu lavender
    alignItems: 'center',
    justifyContent: 'center',
  },
  productName: {
    fontSize: FontSize.md,
    fontWeight: FontWeight.bold,
    color: Colors.textPrimary,
    marginTop: Spacing.xs,
  },
  productCode: {
    fontSize: 10,
    color: Colors.textTertiary,
  },
  productPrice: {
    fontSize: FontSize.sm,
    fontWeight: FontWeight.semibold,
    color: Colors.primaryStart,
    marginTop: 2,
  },
  unitNameText: {
    fontSize: 10,
    color: Colors.textTertiary,
  },
  productStock: {
    fontSize: 10,
    color: Colors.success,
    fontWeight: FontWeight.medium,
    marginTop: 2,
  },
  addButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: Colors.primary,
    borderRadius: BorderRadius.sm,
    height: 44,
    gap: 4,
    marginTop: Spacing.sm,
  },
  addButtonText: {
    fontSize: FontSize.xs,
    fontWeight: FontWeight.semibold,
    color: '#FFFFFF',
  },
  cartFooter: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    height: 76,
    backgroundColor: Colors.surface,
    borderTopWidth: 1.5,
    borderColor: Colors.primaryStart,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: Spacing.lg,
    shadowColor: '#64748B',  // WS-9: abu netral, dulu ungu #6C63FF
    shadowOffset: { width: 0, height: -4 },
    shadowOpacity: 0.12,
    shadowRadius: 16,
    elevation: 10,
  },
  cartFooterLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
    flex: 1,
    flexShrink: 1,
    minWidth: 0,
  },
  cartIconWrapper: {
    width: 44,
    height: 44,
    borderRadius: BorderRadius.md,
    backgroundColor: Colors.primary + '20',
    alignItems: 'center',
    justifyContent: 'center',
  },
  cartBadgeCount: {
    position: 'absolute',
    top: -4,
    right: -4,
    backgroundColor: Colors.secondaryStart,
    borderRadius: BorderRadius.full,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  cartBadgeCountText: {
    fontSize: 9,
    fontWeight: FontWeight.bold,
    color: '#FFFFFF',
  },
  cartFooterLabel: {
    fontSize: 10,
    color: Colors.textTertiary,
    textTransform: 'uppercase',
  },
  cartFooterTotal: {
    fontSize: FontSize.lg,
    fontWeight: FontWeight.bold,
    color: Colors.textPrimary,
  },
  cartFooterButton: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: Colors.primary,
    paddingHorizontal: Spacing.md,
    height: 44,
    borderRadius: BorderRadius.md,
    gap: 4,
  },
  cartFooterButtonText: {
    fontSize: FontSize.sm,
    fontWeight: FontWeight.bold,
    color: '#FFFFFF',
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: Colors.overlay,
    justifyContent: 'center',
    alignItems: 'center',
    padding: Spacing['2xl'],
  },
  modalContent: {
    backgroundColor: Colors.surface,
    borderRadius: BorderRadius.lg,
    width: '100%',
    maxWidth: 400,
    overflow: 'hidden',
  },
  unitModalCard: {
    width: '100%',
    maxWidth: 360,
  },
  modalTitle: {
    fontSize: FontSize.lg,
    fontWeight: FontWeight.bold,
    color: Colors.textPrimary,
    textAlign: 'center',
  },
  modalSubtitle: {
    fontSize: FontSize.xs,
    color: Colors.textSecondary,
    textAlign: 'center',
    marginTop: 4,
    marginBottom: Spacing.xl,
  },
  unitList: {
    gap: Spacing.sm,
    marginBottom: Spacing.xl,
  },
  unitItem: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: Colors.surface,
    borderRadius: BorderRadius.md,
    borderWidth: 1,
    borderColor: Colors.border,
    height: 52,
    paddingHorizontal: Spacing.lg,
  },
  unitItemName: {
    fontSize: FontSize.md,
    fontWeight: FontWeight.bold,
    color: Colors.textPrimary,
  },
  unitItemPrice: {
    fontSize: FontSize.sm,
    color: Colors.primaryStart,
    fontWeight: FontWeight.semibold,
  },
  modalCancelBtn: {
    marginTop: Spacing.sm,
  },
  fullModalContainer: {
    flex: 1,
    backgroundColor: Colors.background,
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
    shadowColor: '#64748B',  // WS-9: abu netral, dulu ungu #6C63FF
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.06,
    shadowRadius: 8,
    elevation: 2,
  },
  modalHeaderTitle: {
    fontSize: FontSize.lg,
    fontWeight: FontWeight.bold,
    color: Colors.textPrimary,
  },
  clearCartText: {
    fontSize: FontSize.sm,
    fontWeight: FontWeight.semibold,
    color: Colors.error,
  },
  customerSelectorCard: {
    padding: Spacing.lg,
    backgroundColor: Colors.surfaceLight,
    borderBottomWidth: 1,
    borderColor: Colors.border,
  },
  customerLabel: {
    fontSize: FontSize.xs,
    color: Colors.textTertiary,
    fontWeight: FontWeight.bold,
    textTransform: 'uppercase',
    marginBottom: Spacing.sm,
  },
  pickerWrapper: {
    flexDirection: 'row',
  },
  pickerScroll: {
    gap: Spacing.sm,
  },
  pickerOption: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: Spacing.md,
    height: 36,
    borderRadius: BorderRadius.full,
    backgroundColor: Colors.glass,
    borderWidth: 1,
    borderColor: Colors.glassBorder,
  },
  pickerOptionActive: {
    backgroundColor: Colors.primary,
    borderColor: Colors.primary,
  },
  pickerOptionText: {
    fontSize: FontSize.xs,
    color: Colors.textSecondary,
    fontWeight: FontWeight.medium,
  },
  pickerOptionTextActive: {
    color: '#FFFFFF',
    fontWeight: FontWeight.bold,
  },
  cartList: {
    padding: Spacing.lg,
    gap: Spacing.lg,
  },
  cartCardItem: {
    backgroundColor: Colors.backgroundSecondary,
  },
  cartItemTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
  },
  cartItemHeader: {
    flex: 1,
  },
  cartItemName: {
    fontSize: FontSize.md,
    fontWeight: FontWeight.bold,
    color: Colors.textPrimary,
  },
  cartItemCode: {
    fontSize: 10,
    color: Colors.textTertiary,
    marginTop: 2,
  },
  cartItemControls: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: Spacing.md,
    paddingTop: Spacing.md,
    borderTopWidth: 1,
    borderColor: Colors.border,
  },
  unitSelector: {
    flexDirection: 'row',
    gap: 6,
  },
  cartUnitBadge: {
    paddingHorizontal: 8,
    paddingVertical: 8,
    borderRadius: BorderRadius.sm,
    backgroundColor: Colors.glass,
    borderWidth: 1,
    borderColor: Colors.glassBorder,
  },
  cartUnitBadgeActive: {
    backgroundColor: Colors.primaryStart + '20',
    borderColor: Colors.primaryStart,
  },
  cartUnitText: {
    fontSize: 10,
    color: Colors.textSecondary,
  },
  cartUnitTextActive: {
    color: Colors.primaryStart,
    fontWeight: FontWeight.bold,
  },
  qtyContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: Colors.glass,
    borderRadius: BorderRadius.full,
    height: 44,
    paddingHorizontal: 6,
    borderWidth: 1,
    borderColor: Colors.glassBorder,
  },
  qtyBtn: {
    width: 40,
    height: 40,
    borderRadius: BorderRadius.full,
    backgroundColor: Colors.primary + '14',  // WS-9: merah merek lembut, dulu ungu lavender
    alignItems: 'center',
    justifyContent: 'center',
  },
  // WS-6: DIHAPUS — style qtyText tidak pernah dipakai (jumlah di keranjang
  // memakai qtyInput, bukan Text qtyText).
  qtyInput: {
    paddingHorizontal: 8,
    paddingVertical: 0,
    height: 40,
    color: Colors.textPrimary,
    fontWeight: FontWeight.bold,
    fontSize: FontSize.md,
    textAlign: 'center',
    minWidth: 60,
  },
  cartItemPriceRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: Spacing.md,
  },
  cartItemUnitPrice: {
    fontSize: FontSize.xs,
    color: Colors.textTertiary,
  },
  cartItemSubtotal: {
    fontSize: FontSize.md,
    fontWeight: FontWeight.bold,
    color: Colors.success,
  },
  calculationCard: {
    backgroundColor: Colors.surface,
    borderTopLeftRadius: BorderRadius.xl,
    borderTopRightRadius: BorderRadius.xl,
    shadowColor: '#64748B',  // WS-9: abu netral, dulu ungu #6C63FF
    shadowOffset: { width: 0, height: -4 },
    shadowOpacity: 0.08,
    shadowRadius: 16,
    elevation: 6,
  },
  calcRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: Spacing.sm,
  },
  calcLabel: {
    fontSize: FontSize.sm,
    color: Colors.textSecondary,
  },
  calcValue: {
    fontSize: FontSize.sm,
    fontWeight: FontWeight.bold,
    color: Colors.textPrimary,
  },
  discountInput: {
    backgroundColor: Colors.glass,
    borderRadius: BorderRadius.sm,
    borderWidth: 1,
    borderColor: Colors.glassBorder,
    height: 40,
    width: 150,
    color: Colors.textPrimary,
    textAlign: 'right',
    paddingHorizontal: Spacing.md,
    fontSize: FontSize.md,
    fontWeight: 'bold',
  },
  grandTotalRow: {
    marginTop: Spacing.sm,
    paddingTop: Spacing.sm,
    borderTopWidth: 1,
    borderColor: Colors.border,
  },
  grandTotalLabel: {
    fontSize: FontSize.md,
    fontWeight: FontWeight.bold,
    color: Colors.textPrimary,
  },
  grandTotalValue: {
    fontSize: FontSize.xl,
    fontWeight: FontWeight.bold,
    color: Colors.primaryStart,
  },
  checkoutBtn: {
    marginTop: Spacing.md,
  },
  checkoutContent: {
    padding: Spacing.lg,
  },
  paymentSummary: {
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: Spacing.xl,
    backgroundColor: Colors.primary + '10',
    borderColor: Colors.primary + '30',
  },
  summaryLabel: {
    fontSize: FontSize.xs,
    fontWeight: FontWeight.bold,
    color: Colors.textTertiary,
    letterSpacing: 1,
  },
  summaryValue: {
    fontSize: FontSize['3xl'],
    fontWeight: FontWeight.bold,
    color: Colors.primaryStart,
    marginTop: 4,
  },
  sectionLabel: {
    fontSize: FontSize.sm,
    fontWeight: FontWeight.bold,
    color: Colors.textSecondary,
    marginBottom: Spacing.md,
  },
  methodGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.md,
    marginBottom: Spacing.xl,
  },
  methodCard: {
    width: '46%',
    backgroundColor: Colors.glass,
    borderWidth: 1,
    borderColor: Colors.glassBorder,
    borderRadius: BorderRadius.md,
    height: 72,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  methodCardActive: {
    backgroundColor: Colors.primary,
    borderColor: Colors.primary,
  },
  methodCardLabel: {
    fontSize: FontSize.xs,
    color: Colors.textSecondary,
    fontWeight: FontWeight.medium,
  },
  methodCardLabelActive: {
    color: '#FFFFFF',
    fontWeight: FontWeight.bold,
  },
  cashInputContainer: {
    marginBottom: Spacing.xl,
  },
  cashLabel: {
    fontSize: FontSize.sm,
    fontWeight: FontWeight.bold,
    color: Colors.textSecondary,
    marginBottom: Spacing.sm,
  },
  cashInput: {
    backgroundColor: Colors.glass,
    borderRadius: BorderRadius.md,
    borderWidth: 1,
    borderColor: Colors.glassBorder,
    height: 56,
    color: Colors.textPrimary,
    fontSize: FontSize.xl,
    fontWeight: FontWeight.bold,
    paddingHorizontal: Spacing.lg,
  },
  quickCashContainer: {
    flexDirection: 'row',
    gap: Spacing.sm,
    marginTop: Spacing.md,
    flexWrap: 'wrap',
  },
  quickCashBtn: {
    backgroundColor: Colors.glass,
    borderWidth: 1,
    borderColor: Colors.glassBorder,
    borderRadius: BorderRadius.full,
    paddingHorizontal: Spacing.md,
    paddingVertical: 8,
  },
  quickCashText: {
    fontSize: FontSize.xs,
    color: Colors.textSecondary,
    fontWeight: FontWeight.semibold,
  },
  changeCard: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: Colors.successLight,
    borderWidth: 1,
    borderColor: Colors.success + '30',
    borderRadius: BorderRadius.md,
    padding: Spacing.md,
    marginTop: Spacing.lg,
  },
  changeLabel: {
    fontSize: FontSize.sm,
    color: Colors.success,
    fontWeight: FontWeight.medium,
  },
  changeValue: {
    fontSize: FontSize.lg,
    fontWeight: FontWeight.bold,
    color: Colors.success,
  },
  notesContainer: {
    marginBottom: Spacing['3xl'],
  },
  notesLabel: {
    fontSize: FontSize.sm,
    fontWeight: FontWeight.bold,
    color: Colors.textSecondary,
    marginBottom: Spacing.sm,
  },
  notesInput: {
    backgroundColor: Colors.glass,
    borderRadius: BorderRadius.md,
    borderWidth: 1,
    borderColor: Colors.glassBorder,
    color: Colors.textPrimary,
    padding: Spacing.md,
    height: 80,
    fontSize: FontSize.sm,
    textAlignVertical: 'top',
  },
  stickyPayBtnContainer: {
    padding: Spacing.lg,
    backgroundColor: Colors.surface,
    borderTopWidth: 1,
    borderColor: Colors.border,
    shadowColor: '#64748B',  // WS-9: abu netral, dulu ungu #6C63FF
    shadowOffset: { width: 0, height: -4 },
    shadowOpacity: 0.08,
    shadowRadius: 12,
    elevation: 8,
  },
  scannerOverlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(0,0,0,0.5)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  scannerFrame: {
    width: 250,
    height: 250,
    borderWidth: 2,
    borderColor: Colors.primary,
    backgroundColor: 'transparent',
  },
  scannerText: {
    color: '#fff',
    marginTop: Spacing.xl,
    fontSize: FontSize.md,
  },
  productImage: {
    width: '100%',
    height: '100%',
    borderRadius: BorderRadius.md,
  },
  modalInput: {
    backgroundColor: '#FFFFFF',
    borderRadius: BorderRadius.md,
    borderWidth: 1,
    borderColor: Colors.glassBorder,
    height: 50,
    color: Colors.textPrimary,
    fontSize: FontSize.md,
    paddingHorizontal: Spacing.lg,
    marginTop: Spacing.xs,
  },
  modalLabel: {
    fontSize: FontSize.sm,
    fontWeight: FontWeight.bold,
    color: Colors.textSecondary,
    marginBottom: 4,
  },
  successModalCard: {
    width: '100%',
    maxWidth: 380,
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: 'rgba(0,0,0,0.1)',
  },
  successIconWrapper: {
    width: 80,
    height: 80,
    borderRadius: BorderRadius.full,
    backgroundColor: Colors.successLight,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: Spacing.md,
  },
  successTitle: {
    fontSize: FontSize.xl,
    fontWeight: FontWeight.bold,
    color: Colors.textPrimary,
    textAlign: 'center',
  },
  successSubtitle: {
    fontSize: FontSize.sm,
    color: Colors.textSecondary,
    textAlign: 'center',
    marginTop: 4,
  },
  changeDisplayBox: {
    backgroundColor: Colors.successLight,
    borderRadius: BorderRadius.md,
    borderWidth: 1,
    borderColor: Colors.success + '20',
    padding: Spacing.md,
    width: '100%',
    alignItems: 'center',
    marginTop: Spacing.lg,
  },
  changeDisplayLabel: {
    fontSize: 10,
    fontWeight: FontWeight.bold,
    color: Colors.success,
    letterSpacing: 1,
  },
  changeDisplayVal: {
    fontSize: FontSize.xl,
    fontWeight: FontWeight.bold,
    color: Colors.success,
    marginTop: 4,
  },
  modalCancelRowBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: Spacing.sm,
    paddingVertical: 10,
    gap: Spacing.xs,
  },
  modalCancelRowText: {
    color: Colors.textSecondary,
    fontSize: FontSize.sm,
    fontWeight: FontWeight.semibold,
  }
});

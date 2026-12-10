import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  FlatList,
  TouchableOpacity,
  TextInput,
  Modal,
  ScrollView,
  ActivityIndicator,
  RefreshControl,
  Alert,
  KeyboardAvoidingView,
  Platform,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { Colors, Spacing, FontSize, FontWeight, BorderRadius } from '../constants/theme';
import { GlassCard, GradientButton } from '../components/ui';
import { stockService, StockMovement } from '../services/stock.service';
import { productService } from '../services/product.service';
import { useAuthStore } from '../stores/auth.store';
import type { Product } from '../types';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { AppToast } from '../utils/toast';
import { getOrCreateIntent, clearIntent, stableFingerprint } from '../utils/intentKey';
import { parseQuantity } from '../utils/moneyInput';
import { mergeUniqueById } from '../utils/list';
import { useDebouncedValue } from '../utils/debounce';

const MOVEMENT_LABEL: Record<string, string> = {
  IN: 'Stok Masuk',
  OUT: 'Stok Keluar',
  ADJUSTMENT: 'Penyesuaian',
  RETURN: 'Barang Return',
};

const MOVEMENT_COLOR: Record<string, string> = {
  IN: Colors.success,
  OUT: Colors.error,
  ADJUSTMENT: Colors.warning,
  RETURN: Colors.info,
};

export const StockOpnameScreen: React.FC = () => {
  const { isAdmin } = useAuthStore();
  const [movements, setMovements] = useState<StockMovement[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  // Gagal muat data (pola Riwayat): tampil sebagai pesan + tombol Coba Lagi,
  // bukan daftar kosong.
  const [loadError, setLoadError] = useState(false);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [loadingMore, setLoadingMore] = useState(false);
  
  // Filters
  const [searchQuery, setSearchQuery] = useState('');
  // QA fix m-24: pencarian di-debounce 300ms supaya tidak memanggil API
  // di setiap ketikan.
  const debouncedSearchQuery = useDebouncedValue(searchQuery, 300);
  const [selectedType, setSelectedType] = useState<string>('');

  // Adjustment Modal
  const [showAdjModal, setShowAdjModal] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  // Ronde 3 (LOG-B): kunci niat opname kini dipersist via `intentKey`
  // (AsyncStorage) + fingerprint isi — lihat `handleAdjustmentSubmit`.

  // Form adjustment states
  const [products, setProducts] = useState<Product[]>([]);
  const [loadingProducts, setLoadingProducts] = useState(false);
  const [searchProductQuery, setSearchProductQuery] = useState('');
  const [selectedProduct, setSelectedProduct] = useState<Product | null>(null);
  const [adjType, setAdjType] = useState<'IN' | 'OUT' | 'ADJUSTMENT'>('ADJUSTMENT');
  const [quantityStr, setQuantityStr] = useState('');
  const [notes, setNotes] = useState('');
  
  // Scanner
  const [showScanner, setShowScanner] = useState(false);
  const [permission, requestPermission] = useCameraPermissions();

  const fetchMovements = useCallback(async (pageNum = 1, reset = true) => {
    if (pageNum === 1) {
      reset ? setLoading(true) : setRefreshing(true);
      setLoadError(false);
    } else {
      setLoadingMore(true);
    }

    try {
      const res = await stockService.getStockMovements({
        search: debouncedSearchQuery || undefined,
        type: selectedType || undefined,
        page: pageNum,
        limit: 15,
      });

      if (res.success && res.data) {
        const rawData = res.data;
        const list = Array.isArray(rawData) ? rawData : (rawData as any).movements || [];
        const pagination = (rawData as any).pagination;

        if (reset || pageNum === 1) {
          setMovements(list);
        } else {
          setMovements((prev) => mergeUniqueById(prev, list));
        }

        if (pagination) {
          setTotalPages(pagination.totalPages || 1);
        }
      } else if (pageNum === 1) {
        // Ronde 3 (F-11): gagal non-exception (mis. res.success=false)
        // sebelumnya diam — daftar lama/kosong tampil tanpa penjelasan.
        setLoadError(true);
      }
    } catch (e) {
      setLoadError(true);
      console.warn('[STOCK OPNAME] Error fetching movements:', e);
    } finally {
      setLoading(false);
      setRefreshing(false);
      setLoadingMore(false);
    }
  }, [debouncedSearchQuery, selectedType]);

  useEffect(() => {
    setPage(1);
    fetchMovements(1, true);
  }, [debouncedSearchQuery, selectedType]);

  const onRefresh = () => {
    setPage(1);
    fetchMovements(1, true);
  };

  const loadMore = () => {
    if (!loadingMore && page < totalPages) {
      const nextPage = page + 1;
      setPage(nextPage);
      fetchMovements(nextPage, false);
    }
  };

  const loadProducts = async (search = '') => {
    setLoadingProducts(true);
    try {
      const res = await productService.getProducts({
        search,
        isActive: true,
        limit: 10,
      });
      if (res.success && res.data) {
        setProducts(res.data.products);
      }
    } catch (e) {
      console.warn('[STOCK OPNAME] Error fetching products:', e);
    } finally {
      setLoadingProducts(false);
    }
  };

  const handleOpenAdjustment = () => {
    if (!isAdmin()) {
      AppToast.error('Akses Ditolak', 'Hanya administrator yang dapat melakukan stock opname.');
      return;
    }
    setSelectedProduct(null);
    setAdjType('ADJUSTMENT');
    setQuantityStr('');
    setNotes('');
    setSearchProductQuery('');
    setProducts([]);
    setShowAdjModal(true);
  };

  // Scanner handler
  const handleBarcodeScanned = async ({ data }: { data: string }) => {
    setShowScanner(false);
    setLoadingProducts(true);
    try {
      // Ronde 3 (F-07): pencarian teks itu fuzzy — hasil pertama BELUM
      // tentu produk yang dipindai. Cocokkan barcode secara persis;
      // bila tidak ada yang cocok, beri tahu (jangan pilih produk salah).
      const res = await productService.getProducts({ search: data, limit: 10 });
      const exact = res.data?.products?.find((p: any) => p.barcode === data);
      if (res.success && exact) {
        setSelectedProduct(exact);
        setSearchProductQuery(exact.name);
      } else {
        Alert.alert('Tidak Ditemukan', `Produk dengan barcode "${data}" tidak ditemukan.`);
      }
    } catch (e) {
      AppToast.error('Error', 'Gagal memproses barcode.');
    } finally {
      setLoadingProducts(false);
    }
  };

  const openScanner = () => {
    if (!permission) {
      requestPermission();
    } else if (!permission.granted) {
      AppToast.error('Izin Kamera', 'Aplikasi membutuhkan izin untuk menggunakan kamera.');
      requestPermission();
      return;
    }
    setShowScanner(true);
  };

  // Submit Adjustment
  const handleAdjustmentSubmit = async () => {
    if (!selectedProduct) {
      AppToast.error('Peringatan', 'Silakan pilih produk terlebih dahulu.');
      return;
    }
    // FIX (Nov 2026): field kosong DITOLAK — dulu Number('') = 0, jadi
    // opname yang tidak sengaja kosong tersimpan sebagai stok 0. Angka 0
    // yang DIKETIK sengaja tetap diizinkan (stok memang kosong).
    if (!quantityStr.trim()) {
      AppToast.error('Peringatan', 'Jumlah stok wajib diisi — kosong bukan 0. Ketik 0 kalau stok memang kosong.');
      return;
    }
    // Ronde 3 (M-02 kelas): "100.000" = 100.000 (bukan 100); "abc"
    // ditolak; "1,5" diparse sebagai 1,5 lalu ditolak di bawah karena
    // server hanya terima qty bulat.
    const qty = parseQuantity(quantityStr);
    if (qty === null || qty < 0) {
      AppToast.error('Peringatan', 'Masukkan jumlah stok valid (minimal 0).');
      return;
    }
    // Ronde 3: server menolak SEMUA qty pecahan (zod int) — tolak di sini
    // dengan pesan jelas, bukan dengan error generik dari server.
    const primaryUnit =
      (selectedProduct as any).productUnits?.find((pu: any) => pu.isPrimary) ||
      (selectedProduct as any).productUnits?.[0];
    if (!Number.isInteger(qty)) {
      const unitName = primaryUnit?.unit?.name;
      AppToast.error(
        'Peringatan',
        unitName
          ? `Jumlah stok untuk satuan ${unitName} harus bilangan bulat (mis. 1, bukan 1,5).`
          : 'Jumlah stok harus bilangan bulat (mis. 1, bukan 1,5).',
      );
      return;
    }
    if (!notes.trim()) {
      AppToast.error('Peringatan', 'Catatan penyesuaian wajib diisi.');
      return;
    }

    if (submitting) return;
    setSubmitting(true);
    try {
      // Ronde 3 (LOG-B): kunci niat dipersist + fingerprint isi.
      const intent = await getOrCreateIntent(
        'opname',
        stableFingerprint({
          productId: selectedProduct.id,
          type: adjType,
          quantity: qty,
          notes: notes.trim(),
        }),
      );
      const res = await stockService.createAdjustment({
        productId: selectedProduct.id,
        type: adjType,
        quantity: qty,
        notes: notes.trim(),
        idempotencyKey: intent.key,
      });

      if (res.success) {
        await clearIntent('opname');
        Alert.alert('Sukses', `Stock Opname produk "${selectedProduct.name}" berhasil disimpan.`);
        setShowAdjModal(false);
        fetchMovements(1, true);
      } else {
        AppToast.error('Gagal', res.error || 'Gagal menyimpan penyesuaian stok.');
      }
    } catch (e) {
      AppToast.error('Error', 'Terjadi kesalahan sistem.');
    } finally {
      setSubmitting(false);
    }
  };

  // Calculate physical stock adjustment difference
  const renderDifference = () => {
    if (!selectedProduct || adjType !== 'ADJUSTMENT' || !quantityStr) return null;
    const current = selectedProduct.currentStock;
    const physical = Number(quantityStr);
    if (isNaN(physical)) return null;
    const diff = physical - current;
    const diffText = diff >= 0 ? `+${diff}` : `${diff}`;
    const diffColor = diff >= 0 ? Colors.success : Colors.error;
    return (
      <Text style={[styles.diffText, { color: diffColor }]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8}>
        Selisih: {diffText} unit dari stok saat ini ({current} unit)
      </Text>
    );
  };

  const renderMovementCard = ({ item, index }: { item: StockMovement; index: number }) => {
    const primaryUnit = item.product?.productUnits?.find((pu: any) => pu.isPrimary) || item.product?.productUnits?.[0];
    const unitSymbol = primaryUnit?.unit?.name || 'unit';
    const color = MOVEMENT_COLOR[item.type] || Colors.textPrimary;
    const sign = item.type === 'IN' ? '+' : item.type === 'OUT' ? '-' : '';
    const isEven = index % 2 === 0;

    return (
      <View style={[styles.tableRow, isEven && styles.tableRowEven]}>
        <Text style={[styles.tableCell, { flex: 1.2 }]} numberOfLines={1}>
          {new Date(item.createdAt).toLocaleDateString('id-ID', {
            day: '2-digit', month: '2-digit', year: '2-digit'
          })}
        </Text>
        <Text style={[styles.tableCell, { flex: 3.5 }]} numberOfLines={2}>
          {item.product?.name}
          {item.notes ? `\n(${item.notes})` : ''}
        </Text>
        <Text style={[styles.tableCell, { flex: 2, textAlign: 'right', fontWeight: 'bold', color }]} numberOfLines={1}>
          {sign}{item.quantity} {unitSymbol}
        </Text>
        <View style={{ flex: 1.8, alignItems: 'center', justifyContent: 'center' }}>
          <View style={[styles.typeBadge, { backgroundColor: color + '15', borderColor: color + '30' }]}>
            <Text style={[styles.typeBadgeText, { color }]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8}>
              {MOVEMENT_LABEL[item.type] || item.type}
            </Text>
          </View>
        </View>
      </View>
    );
  };

  return (
    <SafeAreaView style={styles.container}>
      {/* Search & Filter Header */}
      <View style={styles.header}>
        <View style={styles.searchWrapper}>
          <Ionicons name="search-outline" size={20} color={Colors.textTertiary} />
          <TextInput
            style={styles.searchInput}
            placeholder="Cari riwayat per produk / kode..."
            placeholderTextColor={Colors.textTertiary}
            value={searchQuery}
            onChangeText={setSearchQuery}
            returnKeyType="search"
          />
        </View>

        <View style={styles.filterRow}>
          <ScrollView horizontal nestedScrollEnabled showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6, paddingRight: 12 }}>
            <TouchableOpacity
              style={[styles.typeFilterChip, selectedType === '' && styles.typeFilterChipActive]}
              onPress={() => setSelectedType('')}
            >
              <Text style={[styles.typeFilterText, selectedType === '' && styles.typeFilterTextActive]}>Semua</Text>
            </TouchableOpacity>
            {Object.entries(MOVEMENT_LABEL).map(([key, label]) => (
              <TouchableOpacity
                key={key}
                style={[styles.typeFilterChip, selectedType === key && styles.typeFilterChipActive]}
                onPress={() => setSelectedType(key)}
              >
                <Text style={[styles.typeFilterText, selectedType === key && styles.typeFilterTextActive]}>
                  {label}
                </Text>
              </TouchableOpacity>
            ))}
          </ScrollView>
        </View>
      </View>

      {/* Movements list */}
      {loading ? (
        <View style={styles.loadingBox}>
          <ActivityIndicator size="large" color={Colors.primaryStart} />
          <Text style={styles.loadingLabel}>Memuat data pergerakan stok...</Text>
        </View>
      ) : (
        <View style={styles.tableContainer}>
          {/* Header Tabel */}
          <View style={styles.tableHeader}>
            <Text style={[styles.tableHeaderText, { flex: 1.2 }]} numberOfLines={1}>Tgl</Text>
            <Text style={[styles.tableHeaderText, { flex: 3.5 }]} numberOfLines={1}>Produk</Text>
            <Text style={[styles.tableHeaderText, { flex: 2, textAlign: 'right' }]} numberOfLines={1}>Jml</Text>
            <Text style={[styles.tableHeaderText, { flex: 1.8, textAlign: 'center' }]} numberOfLines={1}>Tipe</Text>
          </View>

          <FlatList
            removeClippedSubviews={true}
            initialNumToRender={15}
            maxToRenderPerBatch={10}
            windowSize={5}
            data={movements}
            keyExtractor={(item) => item.id}
            renderItem={renderMovementCard}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={styles.listContainer}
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
            ListEmptyComponent={
              loadError ? (
                <View style={styles.emptyBox}>
                  <Ionicons name="cloud-offline-outline" size={48} color={Colors.textTertiary} />
                  <Text style={styles.emptyTitle}>Gagal memuat riwayat stok</Text>
                  <Text style={styles.emptyDesc}>Periksa koneksi internet, lalu coba lagi.</Text>
                  <GradientButton
                    title="Coba Lagi"
                    onPress={() => { setPage(1); fetchMovements(1, true); }}
                    size="sm"
                    style={{ marginTop: Spacing.sm }}
                  />
                </View>
              ) : (
                <View style={styles.emptyBox}>
                  <Ionicons name="swap-horizontal-outline" size={48} color={Colors.textTertiary} />
                  <Text style={styles.emptyTitle}>Belum ada pergerakan stok</Text>
                  <Text style={styles.emptyDesc}>
                    {searchQuery || selectedType
                      ? 'Tidak ada pergerakan yang cocok dengan filter.'
                      : 'Riwayat keluar/masuk/penyesuaian stok akan tercatat di sini.'}
                  </Text>
                </View>
              )
            }
          />
        </View>
      )}

      {/* Floating Action Button for Stock Opname */}
      {isAdmin() && (
        <TouchableOpacity
          style={styles.fab}
          onPress={handleOpenAdjustment}
          activeOpacity={0.8}
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          accessibilityRole="button"
          accessibilityLabel="Stock Opname, buat penyesuaian stok"
        >
          <Ionicons name="clipboard-outline" size={24} color="#fff" />
          <Text style={styles.fabText}>Stock Opname</Text>
        </TouchableOpacity>
      )}

      {/* ── STOCK OPNAME ADJUSTMENT MODAL ── */}
      <Modal visible={showAdjModal} animationType="slide" onRequestClose={() => setShowAdjModal(false)}>
        <SafeAreaView style={styles.formContainer}>
          <View style={styles.formHeader}>
            <TouchableOpacity
              onPress={() => setShowAdjModal(false)}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              accessibilityRole="button"
              accessibilityLabel="Kembali"
            >
              <Ionicons name="arrow-back" size={24} color={Colors.textPrimary} />
            </TouchableOpacity>
            <Text style={styles.formHeaderTitle} numberOfLines={1}>Form Stock Opname</Text>
            <TouchableOpacity
              onPress={openScanner}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              accessibilityRole="button"
              accessibilityLabel="Pindai barcode"
            >
              <Ionicons name="barcode-outline" size={24} color={Colors.primaryStart} />
            </TouchableOpacity>
          </View>

          {/* KeyboardAvoidingView — keyboard tidak lagi menutupi input
              bawah & tombol Simpan di form opname. */}
          {showScanner ? (
            <View style={styles.scannerWrapper}>
              <CameraView
                style={StyleSheet.absoluteFillObject}
                onBarcodeScanned={handleBarcodeScanned}
                barcodeScannerSettings={{
                  barcodeTypes: ['qr', 'ean13', 'ean8', 'code128', 'upc_a'],
                }}
              />
              <View style={styles.scannerOverlay}>
                <Text style={styles.scannerOverlayText}>Arahkan kamera ke barcode produk</Text>
                <GradientButton
                  title="Tutup Kamera"
                  onPress={() => setShowScanner(false)}
                  variant="outline"
                  style={{ width: 200, borderColor: '#fff' }}
                  textStyle={{ color: '#fff' }}
                />
              </View>
            </View>
          ) : (
            <KeyboardAvoidingView
              style={{ flex: 1 }}
              behavior={Platform.OS === 'ios' ? 'padding' : undefined}
            >
            <ScrollView style={{ flex: 1 }} contentContainerStyle={[styles.formContent, { flexGrow: 1 }]} keyboardShouldPersistTaps="handled">
              {/* Product selector */}
              <View style={styles.inputGroup}>
                <Text style={styles.inputLabel}>Cari Produk *</Text>
                <View style={styles.productSearchRow}>
                  <TextInput
                    style={[styles.textInput, { flex: 1 }]}
                    placeholder="Ketik nama atau kode produk..."
                    placeholderTextColor={Colors.textTertiary}
                    value={searchProductQuery}
                    returnKeyType="search"
                    onChangeText={(text) => {
                      setSearchProductQuery(text);
                      if (text.length > 1) {
                        loadProducts(text);
                      } else {
                        // WS-3 (paket ke-5): query <= 1 huruf tidak memuat —
                        // tanpa ini, hasil cari query lama tetap tampil di
                        // bawah query baru yang tidak cocok.
                        setProducts([]);
                      }
                    }}
                  />
                  {searchProductQuery.length > 0 && (
                    <TouchableOpacity
                      onPress={() => {
                        setSearchProductQuery('');
                        setSelectedProduct(null);
                        setProducts([]);
                      }}
                      style={styles.clearProductBtn}
                      hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                      accessibilityRole="button"
                      accessibilityLabel="Hapus pencarian produk"
                    >
                      <Ionicons name="close-circle" size={20} color={Colors.textTertiary} />
                    </TouchableOpacity>
                  )}
                </View>

                {/* Dropdown daftar produk — ScrollView supaya opsi bisa
                    di-scroll dan tidak terpotong layar (dulu View
                    maxHeight 180 tanpa scroll). */}
                {loadingProducts ? (
                  <ActivityIndicator size="small" color={Colors.primaryStart} style={{ marginVertical: 8 }} />
                ) : products.length > 0 && !selectedProduct ? (
                  <ScrollView style={styles.productDropdown} nestedScrollEnabled keyboardShouldPersistTaps="handled">
                    {products.map((p) => (
                      <TouchableOpacity
                        key={p.id}
                        style={styles.productDropdownItem}
                        onPress={() => {
                          setSelectedProduct(p);
                          setSearchProductQuery(p.name);
                          setProducts([]);
                        }}
                        accessibilityRole="button"
                        accessibilityLabel={`Pilih produk ${p.name}`}
                      >
                        <Text style={styles.dropdownName} numberOfLines={1}>{p.name}</Text>
                        <Text style={styles.dropdownCode} numberOfLines={1}>{p.code} (Stok: {p.currentStock})</Text>
                      </TouchableOpacity>
                    ))}
                  </ScrollView>
                ) : null}

                {/* Selected Product info card */}
                {selectedProduct && (
                  <GlassCard padding={12} style={styles.selectedProductCard} tinted>
                    <View style={styles.selectedProductRow}>
                      <Ionicons name="cube-outline" size={20} color={Colors.primaryStart} />
                      <View style={{ flex: 1, minWidth: 0 }}>
                        <Text style={styles.selectedName} numberOfLines={1}>{selectedProduct.name}</Text>
                        <Text style={styles.selectedStock} numberOfLines={1}>Stok Tercatat: {selectedProduct.currentStock} unit</Text>
                      </View>
                    </View>
                  </GlassCard>
                )}
              </View>

              {/* Adjustment Type Selection */}
              <View style={styles.inputGroup}>
                <Text style={styles.inputLabel}>Tipe Penyesuaian *</Text>
                <View style={styles.typeSelector}>
                  <TouchableOpacity
                    style={[styles.typeSelectBtn, adjType === 'ADJUSTMENT' && styles.typeSelectBtnActive]}
                    onPress={() => setAdjType('ADJUSTMENT')}
                  >
                    <Text style={[styles.typeSelectText, adjType === 'ADJUSTMENT' && styles.typeSelectTextActive]}>
                      Fisik Aktual
                    </Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[styles.typeSelectBtn, adjType === 'IN' && styles.typeSelectBtnActive]}
                    onPress={() => setAdjType('IN')}
                  >
                    <Text style={[styles.typeSelectText, adjType === 'IN' && styles.typeSelectTextActive]}>
                      Stok Masuk
                    </Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[styles.typeSelectBtn, adjType === 'OUT' && styles.typeSelectBtnActive]}
                    onPress={() => setAdjType('OUT')}
                  >
                    <Text style={[styles.typeSelectText, adjType === 'OUT' && styles.typeSelectTextActive]}>
                      Stok Keluar
                    </Text>
                  </TouchableOpacity>
                </View>
              </View>

              {/* Quantity Input */}
              <View style={styles.inputGroup}>
                <Text style={styles.inputLabel}>
                  {adjType === 'ADJUSTMENT'
                    ? 'Stok Fisik Sebenarnya (Aktual) *'
                    : adjType === 'IN'
                    ? 'Jumlah Stok Tambahan (Masuk) *'
                    : 'Jumlah Stok Dikurangi (Keluar) *'}
                </Text>
                <TextInput
                  style={styles.textInput}
                  placeholder={adjType === 'ADJUSTMENT' ? 'Contoh: 15' : 'Contoh: 5'}
                  placeholderTextColor={Colors.textTertiary}
                  keyboardType="numeric"
                  returnKeyType="done"
                  value={quantityStr}
                  onChangeText={setQuantityStr}
                />
                {renderDifference()}
              </View>

              {/* Adjustment Notes */}
              <View style={styles.inputGroup}>
                <Text style={styles.inputLabel}>Catatan Alasan Penyesuaian *</Text>
                <TextInput
                  style={[styles.textInput, { height: 80, textAlignVertical: 'top', paddingTop: 10 }]}
                  placeholder="Contoh: Selisih opname akhir bulan, barang rusak, retur supplier, dll."
                  placeholderTextColor={Colors.textTertiary}
                  multiline
                  numberOfLines={3}
                  value={notes}
                  onChangeText={setNotes}
                />
              </View>

              <View style={{ height: 40 }} />
            </ScrollView>
            <View style={styles.formFooter}>
              <GradientButton
                title="Simpan Penyesuaian Stok"
                onPress={handleAdjustmentSubmit}
                loading={submitting}
                variant="primary"
                fullWidth
              />
            </View>
            </KeyboardAvoidingView>
          )}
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
    padding: Spacing.lg,
    backgroundColor: Colors.backgroundSecondary,
    borderBottomWidth: 1,
    borderColor: Colors.border,
    gap: Spacing.md,
  },
  searchWrapper: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: Colors.surface,
    borderRadius: BorderRadius.md,
    borderWidth: 1,
    borderColor: Colors.border,
    height: 48,
    paddingHorizontal: Spacing.md,
    gap: Spacing.sm,
  },
  searchInput: {
    flex: 1,
    color: Colors.textPrimary,
    fontSize: FontSize.md,
  },
  filterRow: {
    flexDirection: 'row',
  },
  typeFilterChip: {
    paddingHorizontal: Spacing.md,
    paddingVertical: 6,
    borderRadius: BorderRadius.full,
    backgroundColor: Colors.glass,
    borderWidth: 1,
    borderColor: Colors.glassBorder,
  },
  typeFilterChipActive: {
    backgroundColor: Colors.primaryStart,
    borderColor: Colors.primaryStart,
  },
  typeFilterText: {
    fontSize: FontSize.xs,
    fontWeight: FontWeight.medium,
    color: Colors.textSecondary,
  },
  typeFilterTextActive: {
    color: '#fff',
    fontWeight: FontWeight.bold,
  },
  loadingBox: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: Spacing['2xl'],
    gap: Spacing.md,
  },
  loadingLabel: {
    fontSize: FontSize.sm,
    color: Colors.textSecondary,
  },
  listContainer: {
    paddingBottom: 100, // padding for FAB space
  },
  tableContainer: { flex: 1 },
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
  typeBadge: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: BorderRadius.sm,
    borderWidth: 1,
  },
  typeBadgeText: {
    fontSize: 9,
    fontWeight: FontWeight.bold,
    textTransform: 'uppercase',
  },
  emptyBox: {
    alignItems: 'center',
    justifyContent: 'center',
    padding: Spacing['3xl'],
    gap: Spacing.md,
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
  fab: {
    position: 'absolute',
    bottom: Spacing['2xl'],
    right: Spacing.lg,
    height: 52,
    backgroundColor: Colors.primaryStart,
    borderRadius: BorderRadius.full,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: Spacing.xl,
    gap: 8,
    // iOS shadow
    shadowColor: Colors.primaryStart,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.3,
    shadowRadius: 8,
    // Android shadow
    elevation: 8,
  },
  fabText: {
    color: '#fff',
    fontSize: FontSize.sm,
    fontWeight: FontWeight.bold,
  },
  
  formContainer: {
    flex: 1,
    backgroundColor: Colors.background,
  },
  formHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: Spacing.lg,
    height: 64,
    backgroundColor: Colors.surface,
    borderBottomWidth: 1,
    borderColor: Colors.border,
  },
  formHeaderTitle: {
    fontSize: FontSize.lg,
    fontWeight: FontWeight.bold,
    color: Colors.textPrimary,
    flexShrink: 1,
  },
  formContent: {
    padding: Spacing.lg,
    gap: Spacing.md,
  },
  inputGroup: {
    gap: 6,
  },
  inputLabel: {
    fontSize: FontSize.sm,
    fontWeight: FontWeight.semibold,
    color: Colors.textSecondary,
  },
  productSearchRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  textInput: {
    backgroundColor: Colors.surface,
    borderWidth: 1,
    borderColor: Colors.border,
    borderRadius: BorderRadius.md,
    height: 48,
    paddingHorizontal: Spacing.md,
    fontSize: FontSize.md,
    color: Colors.textPrimary,
  },
  clearProductBtn: {
    position: 'absolute',
    right: 12,
  },
  productDropdown: {
    backgroundColor: Colors.surface,
    borderWidth: 1,
    borderColor: Colors.border,
    borderRadius: BorderRadius.md,
    maxHeight: 180,
    overflow: 'hidden',
  },
  productDropdownItem: {
    padding: Spacing.md,
    borderBottomWidth: 1,
    borderColor: Colors.borderLight,
  },
  dropdownName: {
    fontSize: FontSize.sm,
    fontWeight: FontWeight.bold,
    color: Colors.textPrimary,
  },
  dropdownCode: {
    fontSize: FontSize.xs,
    color: Colors.textTertiary,
    marginTop: 2,
  },
  selectedProductCard: {
    marginTop: 4,
  },
  selectedProductRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
  },
  selectedName: {
    fontSize: FontSize.sm,
    fontWeight: FontWeight.bold,
    color: Colors.textPrimary,
  },
  selectedStock: {
    fontSize: FontSize.xs,
    color: Colors.textSecondary,
  },
  typeSelector: {
    flexDirection: 'row',
    gap: Spacing.sm,
  },
  typeSelectBtn: {
    flex: 1,
    height: 44,
    borderRadius: BorderRadius.md,
    borderWidth: 1,
    borderColor: Colors.border,
    backgroundColor: Colors.surfaceLight,
    alignItems: 'center',
    justifyContent: 'center',
  },
  typeSelectBtnActive: {
    backgroundColor: Colors.primaryStart,
    borderColor: Colors.primaryStart,
  },
  typeSelectText: {
    fontSize: FontSize.sm,
    fontWeight: FontWeight.medium,
    color: Colors.textSecondary,
  },
  typeSelectTextActive: {
    color: '#fff',
    fontWeight: FontWeight.bold,
  },
  diffText: {
    fontSize: 11,
    fontWeight: FontWeight.semibold,
    marginTop: 2,
  },
  formFooter: {
    padding: Spacing.lg,
    backgroundColor: Colors.surface,
    borderTopWidth: 1,
    borderColor: Colors.border,
  },
  
  scannerWrapper: {
    flex: 1,
    backgroundColor: '#000',
  },
  scannerOverlay: {
    position: 'absolute',
    bottom: 40,
    left: 0,
    right: 0,
    alignItems: 'center',
    gap: 16,
  },
  scannerOverlayText: {
    color: '#fff',
    fontSize: FontSize.md,
    fontWeight: FontWeight.semibold,
    textAlign: 'center',
    textShadowColor: 'rgba(0,0,0,0.8)',
    textShadowOffset: { width: 1, height: 1 },
    textShadowRadius: 4,
  },
});

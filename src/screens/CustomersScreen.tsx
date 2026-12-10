/**
 * CustomersScreen — halaman Daftar Pelanggan.
 *
 * WS-3 (26 Nov 2026, paket perbaikan APK ke-2) — samakan tampilan
 * dengan TransactionHistoryScreen ("itu bagus dan keren"): baris tabel
 * satu baris per customer (Pelanggan | Tipe | No. HP), teks singkat,
 * zebra striping, dan info lengkap (alamat, poin, 5 transaksi terakhir,
 * tombol Edit & Lihat Riwayat Lengkap) pindah ke modal detail layar
 * penuh seperti detail history. Filter pencarian tetap (server,
 * debounce 300ms); ditambah chip filter tipe (klien saja, seperti chip
 * di Salesman & Poin) supaya bahasa visual ketiga layar sama.
 * LOGIKA TIDAK BERUBAH: endpoint, CRUD, debounce, dan riwayat
 * transaksi di modal sama seperti sebelumnya.
 */
import React, { useState, useCallback, useMemo } from 'react';
import { View, Text, StyleSheet, FlatList, TouchableOpacity, TextInput, ActivityIndicator, RefreshControl, Modal, ScrollView, Alert, KeyboardAvoidingView, Platform } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useNavigation, useFocusEffect } from '@react-navigation/native';
import { Colors, FontSize, FontWeight, BorderRadius, Spacing } from '../constants/theme';
import { GlassCard, GradientButton, FieldError } from '../components/ui';
import { masterService } from '../services/master.service';
import { salesService } from '../services/sales.service';
import type { Customer, CustomerType, Sale } from '../types';
import { useDebouncedValue } from '../utils/debounce';
import { AppToast } from '../utils/toast';

// Aksen visual WS-3 — merah gelap, sama dengan Salesman & Poin.
const ACCENT = '#7F1D1D';

type TypeFilter = 'ALL' | CustomerType;

export const CustomersScreen: React.FC = () => {
  const navigation = useNavigation<any>();
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [search, setSearch] = useState('');
  // QA fix m-24: pencarian di-debounce 300ms supaya tidak memanggil API
  // di setiap ketikan.
  const debouncedSearch = useDebouncedValue(search, 300);
  // WS-3: filter tipe (klien saja — tidak mengubah data/API).
  const [typeFilter, setTypeFilter] = useState<TypeFilter>('ALL');

  // Modals state
  const [selectedCustomer, setSelectedCustomer] = useState<Customer | null>(null);
  const [showDetail, setShowDetail] = useState(false);
  const [recentSales, setRecentSales] = useState<Sale[]>([]);
  const [loadingSales, setLoadingSales] = useState(false);

  const [showForm, setShowForm] = useState(false);
  const [formData, setFormData] = useState<Partial<Customer>>({ type: 'UMUM' });
  // Ronde 3 (UI-150): error inline di bawah field (pola UI-143) — dulu
  // hanya toast, pengguna tidak tahu field mana yang salah.
  const [nameError, setNameError] = useState('');
  const [phoneError, setPhoneError] = useState('');
  const [saving, setSaving] = useState(false);
  // UI-007 (kat. D): gagal muat jangan tampil daftar kosong palsu —
  // tampilkan pesan gagal + tombol "Coba Lagi".
  const [loadError, setLoadError] = useState(false);

  const loadData = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    else setLoading(true);
    setLoadError(false);

    try {
      const res = await masterService.getCustomers(debouncedSearch || undefined);
      if (res.success && res.data?.customers) {
        setCustomers(res.data.customers);
      } else {
        setLoadError(true);
      }
    } catch (e) {
      console.warn('[CUSTOMERS] Error loading customers:', e);
      setLoadError(true);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [debouncedSearch]);

  useFocusEffect(
    useCallback(() => {
      loadData();
    }, [loadData])
  );

  const onRefresh = () => loadData(true);

  // Filter tipe di sisi klien (di atas hasil pencarian server).
  const filteredCustomers = useMemo(() => {
    if (typeFilter === 'ALL') return customers;
    return customers.filter((c) => c.type === typeFilter);
  }, [customers, typeFilter]);

  const getCustomerTypeColor = (type: string) => {
    switch (type) {
      case 'REGULER': return Colors.primaryStart;
      case 'GROSIR': return Colors.success;
      case 'PROYEK': return Colors.warning;
      case 'UMUM': return Colors.info;
      default: return Colors.textTertiary;
    }
  };

  const openDetail = async (customer: Customer) => {
    setSelectedCustomer(customer);
    setShowDetail(true);
    setLoadingSales(true);
    try {
      const res = await salesService.getSales({ customerId: customer.id, limit: 5 });
      if (res.success && res.data) {
        setRecentSales((res.data as any).sales || res.data);
      } else {
        setRecentSales([]);
      }
    } catch (e) {
      console.warn('[CUSTOMERS] fetch recent sales error', e);
      setRecentSales([]);
    } finally {
      setLoadingSales(false);
    }
  };

  const openAddForm = () => {
    const hasUmum = customers.some(c => c.type === 'UMUM');
    setFormData({ type: hasUmum ? 'REGULER' : 'UMUM', name: '', phone: '', address: '' });
    setNameError('');
    setPhoneError('');
    setShowForm(true);
  };

  const openEditForm = (customer: Customer) => {
    setFormData({ ...customer });
    setNameError('');
    setPhoneError('');
    setShowDetail(false);
    setShowForm(true);
  };

  const handleSave = async () => {
    // Ronde 3 (M-12): guard di fungsi, bukan hanya prop disabled —
    // dua ketukan cepat sebelum re-render tidak boleh menjalankan
    // handler 2x (bisa bikin data master ganda).
    if (saving) return;
    // Ronde 3 (F-06): nama hanya spasi lolos sebelumnya ("   " truthy);
    // trim dulu. Nomor HP bila diisi harus mirip nomor HP (9–15 digit).
    const name = (formData.name || '').trim();
    if (!name) {
      setNameError('Nama pelanggan wajib diisi');
      return;
    }
    setNameError('');
    const phone = (formData.phone || '').trim();
    if (phone) {
      const digits = phone.replace(/\D/g, '');
      if (!/^[+0-9][0-9\s\-()]*$/.test(phone) || digits.length < 9 || digits.length > 15) {
        setPhoneError('Nomor HP tidak valid (9–15 digit, contoh: 081234567890).');
        return;
      }
    }
    setPhoneError('');
    setSaving(true);
    try {
      const payload = {
        name,
        phone,
        address: (formData.address || '').trim(),
        type: formData.type || 'UMUM',
      };
      
      let res;
      if (formData.id) {
        res = await masterService.updateCustomer(formData.id, payload);
      } else {
        res = await masterService.createCustomer(payload);
      }
      if (res.success) {
        AppToast.success('Sukses', 'Data pelanggan berhasil disimpan');
        setShowForm(false);
        loadData();
      } else {
        AppToast.error('Gagal', res.error || 'Gagal menyimpan data');
      }
    } catch (e) {
      AppToast.error('Error', 'Terjadi kesalahan sistem');
    } finally {
      setSaving(false);
    }
  };

  const typeChips: { key: TypeFilter; label: string }[] = [
    { key: 'ALL', label: 'Semua Tipe' },
    { key: 'UMUM', label: 'Umum' },
    { key: 'REGULER', label: 'Reguler' },
    { key: 'GROSIR', label: 'Grosir' },
    { key: 'PROYEK', label: 'Proyek' },
  ];

  // Baris tabel ala History: satu baris, teks singkat, tap = detail.
  // Alamat, poin & riwayat transaksi pindah ke modal detail (WS-3).
  const renderItem = ({ item, index }: { item: Customer; index: number }) => {
    const typeColor = getCustomerTypeColor(item.type);
    const isEven = index % 2 === 0;

    return (
      <TouchableOpacity
        onPress={() => openDetail(item)}
        activeOpacity={0.7}
        style={[styles.tableRow, isEven && styles.tableRowEven]}
      >
        <Text style={[styles.tableCell, styles.colName, styles.nameText]} numberOfLines={1}>{item.name}</Text>
        <View style={[styles.colType, styles.typeCellWrap]}>
          <View style={[styles.typeBadgeSm, { backgroundColor: typeColor + '15' }]}>
            <Text style={[styles.typeTextSm, { color: typeColor }]}>{item.type}</Text>
          </View>
        </View>
        <Text style={[styles.tableCell, styles.colPhone]} numberOfLines={1}>{item.phone || '-'}</Text>
      </TouchableOpacity>
    );
  };

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.header}>
        <TouchableOpacity
          style={styles.backButton}
          onPress={() => navigation.goBack()}
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          accessibilityRole="button"
          accessibilityLabel="Kembali"
        >
          <Ionicons name="arrow-back" size={24} color={Colors.textPrimary} />
        </TouchableOpacity>
        <Text style={styles.headerTitleText}>Daftar Pelanggan</Text>
      </View>

      {/* Pencarian — pola History (bar pencarian + strip chip) */}
      <View style={styles.searchBar}>
        <View style={styles.searchWrapper}>
          <Ionicons name="search-outline" size={18} color={Colors.textTertiary} />
          <TextInput
            style={styles.searchInput}
            placeholder="Cari nama atau telepon..."
            placeholderTextColor={Colors.textTertiary}
            value={search}
            onChangeText={setSearch}
            onSubmitEditing={() => loadData()}
            returnKeyType="search"
          />
          {search ? (
            <TouchableOpacity
              onPress={() => { setSearch(''); loadData(); }}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              accessibilityRole="button"
              accessibilityLabel="Hapus pencarian"
            >
              <Ionicons name="close-circle" size={18} color={Colors.textTertiary} />
            </TouchableOpacity>
          ) : null}
        </View>
      </View>
      {/* UI-120 (laporan Jery 9 Des 2026): strip filter dulu membentang
          selebar layar dengan ruang kosong besar di tengah — chip dibungkus
          View di dalam ScrollView horizontal + bar latar penuh. Kini chip
          jadi anak langsung ScrollView (pola POS/Debt/Delivery) dengan
          layout di contentContainerStyle + flexGrow: 0, jadi lebarnya
          mengikuti isi. Logika filter tidak berubah. */}
      <ScrollView
        horizontal
        nestedScrollEnabled
        showsHorizontalScrollIndicator={false}
        style={styles.chipStrip}
        contentContainerStyle={styles.chipRow}
      >
        {typeChips.map((chip) => (
          <TouchableOpacity
            key={chip.key}
            onPress={() => setTypeFilter(chip.key)}
            style={[styles.chip, typeFilter === chip.key && styles.chipActive]}
          >
            <Text style={[styles.chipText, typeFilter === chip.key && styles.chipTextActive]}>{chip.label}</Text>
          </TouchableOpacity>
        ))}
      </ScrollView>
      <Text style={styles.resultCount}>
        Menampilkan {filteredCustomers.length} dari {customers.length} pelanggan
      </Text>

      {loading ? (
        <View style={styles.centerBox}>
          <ActivityIndicator size="large" color={ACCENT} />
        </View>
      ) : loadError && customers.length === 0 ? (
        <View style={styles.emptyBox}>
          <Ionicons name="cloud-offline-outline" size={48} color={Colors.textTertiary} />
          <Text style={styles.emptyTitle}>Gagal memuat pelanggan</Text>
          <Text style={styles.emptyDesc}>Periksa koneksi internet, lalu coba lagi.</Text>
          <GradientButton
            title="Coba Lagi"
            onPress={() => loadData()}
            size="sm"
            style={{ marginTop: Spacing.sm }}
          />
        </View>
      ) : (
        <View style={styles.tableContainer}>
          {/* Kepala tabel — sama seperti History */}
          <View style={styles.tableHeader}>
            <Text style={[styles.tableHeaderText, styles.colName]}>Pelanggan</Text>
            <Text style={[styles.tableHeaderText, styles.colType, { textAlign: 'center' }]}>Tipe</Text>
            <Text style={[styles.tableHeaderText, styles.colPhone]}>No. HP</Text>
          </View>

          <FlatList
            data={filteredCustomers}
            keyExtractor={item => item.id}
            renderItem={renderItem}
            contentContainerStyle={styles.listContent}
            refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={ACCENT} />}
            removeClippedSubviews={true}
            initialNumToRender={15}
            maxToRenderPerBatch={10}
            windowSize={5}
            ListEmptyComponent={
              <View style={styles.emptyBox}>
                <Ionicons name="people-outline" size={48} color={Colors.textTertiary} style={{ marginBottom: 8 }} />
                <Text style={styles.emptyTitle}>
                  {customers.length === 0 ? 'Belum ada pelanggan' : 'Pelanggan tidak ditemukan'}
                </Text>
                <Text style={styles.emptyDesc}>
                  {customers.length === 0
                    ? 'Pelanggan yang ditambahkan akan tampil di sini.'
                    : 'Coba kata kunci atau filter tipe yang lain.'}
                </Text>
              </View>
            }
          />
        </View>
      )}

      {/* FAB Add */}
      <TouchableOpacity
        style={styles.fab}
        onPress={openAddForm}
        hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
        accessibilityRole="button"
        accessibilityLabel="Tambah pelanggan baru"
      >
        <Ionicons name="add" size={30} color="#FFF" />
      </TouchableOpacity>

      {/* ── MODAL DETAIL (WS-3): layar penuh ala detail History.
          Isi sama seperti sebelumnya (data, poin, 5 transaksi
          terakhir, Edit, Lihat Riwayat Lengkap). ── */}
      <Modal visible={showDetail} animationType="slide" onRequestClose={() => setShowDetail(false)}>
        <SafeAreaView style={styles.detailContainer}>
          <View style={styles.detailHeader}>
            <TouchableOpacity
              onPress={() => setShowDetail(false)}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              accessibilityRole="button"
              accessibilityLabel="Kembali"
            >
              <Ionicons name="arrow-back" size={24} color={Colors.textPrimary} />
            </TouchableOpacity>
            <Text style={styles.detailHeaderTitle} numberOfLines={1}>Detail Pelanggan</Text>
            <TouchableOpacity
              onPress={() => setShowDetail(false)}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              accessibilityRole="button"
              accessibilityLabel="Tutup detail pelanggan"
            >
              <Ionicons name="close" size={24} color={Colors.textPrimary} />
            </TouchableOpacity>
          </View>

          {selectedCustomer && (
            <ScrollView style={{ flex: 1 }} contentContainerStyle={[styles.detailContent, { flexGrow: 1 }]}>
              <GlassCard padding={16} style={styles.detailSection}>
                <Text style={styles.detailName} numberOfLines={2}>{selectedCustomer.name}</Text>
                <View style={styles.detailRow}>
                  <Text style={styles.detailLabel}>Kode</Text>
                  <Text style={styles.detailValue} numberOfLines={1}>{selectedCustomer.code}</Text>
                </View>
                <View style={styles.detailRow}>
                  <Text style={styles.detailLabel}>No HP</Text>
                  <Text style={styles.detailValue} numberOfLines={1}>{selectedCustomer.phone || '-'}</Text>
                </View>
                <View style={styles.detailRow}>
                  <Text style={styles.detailLabel}>Tipe</Text>
                  <View style={[styles.typeBadge, { alignSelf: 'flex-start', backgroundColor: getCustomerTypeColor(selectedCustomer.type) + '15', borderColor: getCustomerTypeColor(selectedCustomer.type) }]}>
                    <Text style={[styles.typeText, { color: getCustomerTypeColor(selectedCustomer.type) }]}>{selectedCustomer.type}</Text>
                  </View>
                </View>
                <View style={styles.detailRow}>
                  <Text style={styles.detailLabel}>Alamat</Text>
                  <Text style={styles.detailValue} numberOfLines={3}>{selectedCustomer.address || '-'}</Text>
                </View>
                {/* Poin loyalitas (PKG-D, perbaikan 7 item #6) — dari
                    backend setelah PKG-A di-deploy; customer UMUM tidak
                    pernah dapat poin. */}
                <View style={styles.detailRow}>
                  <Text style={styles.detailLabel}>Poin</Text>
                  <Text style={styles.detailValue}>
                    {selectedCustomer.points ?? 0} poin
                    {selectedCustomer.type === 'UMUM' ? ' (Umum tidak dapat poin)' : ''}
                  </Text>
                </View>
              </GlassCard>

              <TouchableOpacity style={styles.editBtn} onPress={() => openEditForm(selectedCustomer)}>
                <Ionicons name="create-outline" size={16} color={ACCENT} />
                <Text style={styles.editBtnText}>Edit Data Pelanggan</Text>
              </TouchableOpacity>

              <Text style={styles.sectionTitle}>5 Transaksi Terakhir</Text>
              {loadingSales ? (
                <ActivityIndicator size="small" color={ACCENT} style={{ margin: 20 }} />
              ) : recentSales.length > 0 ? (
                recentSales.map(sale => (
                  <View key={sale.id} style={styles.recentSaleItem}>
                    <View style={styles.recentSaleLeft}>
                      <Text style={styles.saleInvoice} numberOfLines={1}>{sale.invoiceNumber}</Text>
                      <Text style={styles.saleDate} numberOfLines={1}>{new Date(sale.createdAt || sale.saleDate).toLocaleDateString('id-ID')}</Text>
                    </View>
                    <Text style={styles.saleTotal} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8}>Rp {sale.grandTotal.toLocaleString('id-ID')}</Text>
                  </View>
                ))
              ) : (
                <Text style={styles.emptyTextCenter}>Belum ada riwayat transaksi</Text>
              )}

              <GradientButton
                title="Lihat Riwayat Lengkap"
                onPress={() => {
                  setShowDetail(false);
                  navigation.navigate('History', { customerId: selectedCustomer.id });
                }}
                style={{ marginTop: 24, marginBottom: 40 }}
              />
            </ScrollView>
          )}
        </SafeAreaView>
      </Modal>

      {/* Form Modal */}
      <Modal visible={showForm} transparent animationType="fade" onRequestClose={() => setShowForm(false)}>
        <View style={styles.modalOverlay}>
          {/* UI-007 (kat. B): KeyboardAvoidingView — keyboard tidak lagi
              menutupi input bawah & tombol Simpan. */}
          <KeyboardAvoidingView
            style={styles.modalKav}
            behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          >
          <View style={[styles.modalContent, { maxHeight: '80%' }]}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.85}>{formData.id ? 'Edit Pelanggan' : 'Tambah Pelanggan Baru'}</Text>
              <TouchableOpacity
                onPress={() => setShowForm(false)}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                accessibilityRole="button"
                accessibilityLabel="Tutup formulir pelanggan"
              >
                <Ionicons name="close" size={24} color={Colors.textPrimary} />
              </TouchableOpacity>
            </View>

            <ScrollView style={{ flex: 1, padding: 16 }} contentContainerStyle={{ flexGrow: 1, paddingBottom: 24 }} keyboardShouldPersistTaps="handled">
              <Text style={styles.inputLabel}>Nama Pelanggan <Text style={{color: Colors.error}}>*</Text></Text>
              <TextInput
                style={[styles.input, nameError ? styles.inputError : null]}
                value={formData.name || ''}
                onChangeText={(t) => { setFormData(p => ({ ...p, name: t })); if (nameError) setNameError(''); }}
                placeholder="Masukkan nama"
                placeholderTextColor={Colors.textTertiary}
                returnKeyType="next"
              />
              <FieldError message={nameError} />

              <Text style={styles.inputLabel}>Tipe Pelanggan</Text>
              <View style={styles.typeSelectorRow}>
                {['UMUM', 'REGULER', 'GROSIR', 'PROYEK']
                  .filter(t => t !== 'UMUM' || formData.type === 'UMUM' || !customers.some(c => c.type === 'UMUM'))
                  .map(t => (
                  <TouchableOpacity
                    key={t}
                    style={[styles.typeBtn, formData.type === t && styles.typeBtnActive]}
                    onPress={() => setFormData(p => ({ ...p, type: t as any }))}
                    hitSlop={{ top: 4, bottom: 4, left: 4, right: 4 }}
                    accessibilityRole="button"
                    accessibilityLabel={`Tipe pelanggan ${t}`}
                    accessibilityState={{ selected: formData.type === t }}
                  >
                    <Text style={[styles.typeBtnText, formData.type === t && styles.typeBtnTextActive]}>{t}</Text>
                  </TouchableOpacity>
                ))}
              </View>

              <Text style={styles.inputLabel}>No WhatsApp / HP</Text>
              <TextInput
                style={[styles.input, phoneError ? styles.inputError : null]}
                value={formData.phone || ''}
                onChangeText={(t) => { setFormData(p => ({ ...p, phone: t })); if (phoneError) setPhoneError(''); }}
                placeholder="Contoh: 0812345678"
                placeholderTextColor={Colors.textTertiary}
                keyboardType="phone-pad"
                returnKeyType="next"
              />
              <FieldError message={phoneError} />

              <Text style={styles.inputLabel}>Alamat</Text>
              <TextInput
                style={[styles.input, { height: 80, textAlignVertical: 'top' }]}
                value={formData.address || ''}
                onChangeText={(t) => setFormData(p => ({ ...p, address: t }))}
                placeholder="Alamat lengkap"
                placeholderTextColor={Colors.textTertiary}
                multiline
                returnKeyType="done"
              />

              <GradientButton
                title={saving ? "Menyimpan..." : "Simpan Data"}
                onPress={handleSave}
                disabled={saving}
                style={{ marginTop: 24, marginBottom: 40 }}
              />
            </ScrollView>
          </View>
          </KeyboardAvoidingView>
        </View>
      </Modal>

    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  // Koordinator (26 Nov 2026): container transparan supaya background kaca app-wide (AppBackground di App.tsx) terlihat di layar ini juga.
  container: { flex: 1, backgroundColor: 'transparent' },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 16,
    backgroundColor: Colors.surface,
    borderBottomWidth: 1,
    borderBottomColor: Colors.border,
  },
  backButton: { marginRight: 16 },
  headerTitleText: { fontSize: FontSize.lg, fontWeight: FontWeight.bold, color: Colors.textPrimary },
  centerBox: { flex: 1, alignItems: 'center', justifyContent: 'center', marginTop: 48 },
  // Kotak kosong/gagal — pola TransactionHistoryScreen.
  emptyBox: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 48, gap: 12 },
  emptyTitle: { fontSize: FontSize.lg, fontWeight: FontWeight.bold, color: Colors.textPrimary, textAlign: 'center' },
  emptyDesc: { fontSize: FontSize.sm, color: Colors.textSecondary, textAlign: 'center' },
  emptyTextCenter: { color: Colors.textTertiary, fontSize: FontSize.sm, textAlign: 'center', marginVertical: 16 },
  // Pencarian + chip filter — pola History.
  searchBar: {
    flexDirection: 'row',
    padding: Spacing.lg,
    gap: Spacing.sm,
    backgroundColor: Colors.surface,
    borderBottomWidth: 1,
    borderColor: Colors.border,
  },
  searchWrapper: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: Colors.surfaceLight,
    borderRadius: BorderRadius.md,
    borderWidth: 1,
    borderColor: Colors.border,
    paddingHorizontal: Spacing.md,
    height: 44,
    gap: Spacing.sm,
  },
  searchInput: { flex: 1, color: Colors.textPrimary, fontSize: FontSize.sm },
  // UI-120: strip filter ringkas — tanpa bar latar selebar layar
  // (background + border bawah dihapus); flexGrow: 0 supaya ScrollView
  // horizontal tidak ikut membesar (baseHorizontal RN memberi flexGrow: 1).
  chipStrip: {
    flexGrow: 0,
    paddingVertical: 8,
  },
  // UI-120: dipakai sebagai contentContainerStyle ScrollView (bukan View
  // pembungkus) + flexGrow: 0, supaya lebar baris chip mengikuti isi.
  chipRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm, paddingHorizontal: 12, flexGrow: 0 },
  chip: {
    paddingHorizontal: 10, paddingVertical: 6, borderRadius: BorderRadius.full,
    borderWidth: 1, borderColor: 'rgba(0,0,0,0.12)', backgroundColor: Colors.surface,
  },
  chipActive: { backgroundColor: ACCENT, borderColor: ACCENT },
  chipText: { fontSize: FontSize.xs, fontWeight: FontWeight.semibold, color: Colors.textPrimary },
  chipTextActive: { color: '#FFFFFF' },
  resultCount: { fontSize: FontSize.xs, color: Colors.textTertiary, paddingHorizontal: 12, paddingVertical: 8 },
  // Tabel — disalin dari TransactionHistoryScreen (zebra, sel 12px).
  tableContainer: { flex: 1 },
  // 96 = tinggi FAB 56 + bottom 24 + ruang 16, supaya baris terakhir
  // bisa digulir keluar dari balik FAB.
  listContent: { paddingBottom: 96 },
  tableHeader: {
    flexDirection: 'row',
    backgroundColor: Colors.surface,
    paddingVertical: 12,
    paddingHorizontal: 10,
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
    paddingHorizontal: 10,
    backgroundColor: Colors.background,
    borderBottomWidth: 1,
    borderColor: Colors.border + '80',
  },
  tableRowEven: { backgroundColor: Colors.surface },
  tableCell: { fontSize: 12, color: Colors.textPrimary },
  colName: { flex: 2.2, minWidth: 0, flexShrink: 1 },
  colType: { flex: 1.0 },
  colPhone: { flex: 1.8, minWidth: 0, flexShrink: 1 },
  nameText: { fontWeight: FontWeight.bold },
  typeCellWrap: { alignItems: 'center', justifyContent: 'center' },
  typeBadgeSm: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
    alignItems: 'center',
    justifyContent: 'center',
  },
  typeTextSm: { fontSize: 9, fontWeight: 'bold' },
  typeBadge: { paddingHorizontal: 8, paddingVertical: 4, borderRadius: BorderRadius.sm, borderWidth: 1 },
  typeText: { fontSize: 10, fontWeight: 'bold' },
  fab: {
    position: 'absolute',
    bottom: 24,
    right: 24,
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: ACCENT,
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 4,
    shadowColor: ACCENT,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.3,
    shadowRadius: 8,
  },
  // Modal detail layar penuh — pola TransactionHistoryScreen.
  detailContainer: { flex: 1, backgroundColor: Colors.background },
  detailHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    height: 64,
    backgroundColor: Colors.surface,
    borderBottomWidth: 1,
    borderColor: Colors.border,
    paddingHorizontal: Spacing.lg,
  },
  detailHeaderTitle: { fontSize: FontSize.lg, fontWeight: FontWeight.bold, color: Colors.textPrimary, flexShrink: 1, minWidth: 0 },
  detailContent: { padding: Spacing.lg, gap: Spacing.md },
  detailSection: { gap: 8 },
  detailName: { fontSize: FontSize.xl, fontWeight: FontWeight.extrabold, color: Colors.textPrimary },
  detailRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 4,
  },
  detailLabel: { fontSize: FontSize.sm, color: Colors.textTertiary, flexShrink: 0, marginRight: 12 },
  detailValue: { flex: 1, flexShrink: 1, minWidth: 0, fontSize: FontSize.sm, color: Colors.textPrimary, fontWeight: '500', textAlign: 'right' },
  editBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: ACCENT + '15',
    paddingVertical: 12,
    borderRadius: BorderRadius.md,
    marginTop: 8,
    marginBottom: 24,
  },
  editBtnText: { color: ACCENT, fontWeight: 'bold', fontSize: FontSize.sm },
  sectionTitle: { fontSize: FontSize.md, fontWeight: 'bold', color: Colors.textSecondary, marginBottom: 12 },
  recentSaleItem: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderColor: Colors.border,
    gap: 8,
  },
  recentSaleLeft: { flex: 1, flexShrink: 1, minWidth: 0 },
  saleInvoice: { fontSize: FontSize.sm, fontWeight: 'bold', color: Colors.textPrimary },
  saleDate: { fontSize: FontSize.xs, color: Colors.textTertiary, marginTop: 2 },
  saleTotal: { fontSize: FontSize.sm, fontWeight: 'bold', color: ACCENT, flexShrink: 0 },
  modalKav: { flex: 1, justifyContent: 'flex-end' },
  modalOverlay: {
    flex: 1,
    backgroundColor: Colors.overlay,
    justifyContent: 'flex-end',
  },
  modalContent: {
    backgroundColor: Colors.background,
    borderTopLeftRadius: BorderRadius.xl,
    borderTopRightRadius: BorderRadius.xl,
    minHeight: '50%',
    maxHeight: '90%',
  },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: 16,
    borderBottomWidth: 1,
    borderColor: Colors.border,
  },
  modalTitle: { flex: 1, flexShrink: 1, minWidth: 0, fontSize: FontSize.lg, fontWeight: 'bold', color: Colors.textPrimary },
  inputLabel: { fontSize: FontSize.sm, color: Colors.textSecondary, marginBottom: 6, marginTop: 12, fontWeight: '500' },
  input: {
    backgroundColor: Colors.surface,
    borderWidth: 1,
    borderColor: Colors.border,
    borderRadius: BorderRadius.md,
    paddingHorizontal: 12,
    height: 44,
    color: Colors.textPrimary,
  },
  // Ronde 3 (UI-150): border merah pada field yang salah.
  inputError: {
    borderColor: Colors.error,
  },
  typeSelectorRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  typeBtn: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: BorderRadius.md,
    borderWidth: 1,
    borderColor: Colors.border,
    backgroundColor: Colors.surface,
  },
  typeBtnActive: {
    backgroundColor: ACCENT + '15',
    borderColor: ACCENT,
  },
  typeBtnText: { fontSize: 11, color: Colors.textSecondary, fontWeight: '500' },
  typeBtnTextActive: { color: ACCENT, fontWeight: 'bold' },
});

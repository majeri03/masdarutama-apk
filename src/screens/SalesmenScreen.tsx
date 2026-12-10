/**
 * SalesmenScreen — halaman Salesman (24 Nov 2026, pisah Sales & Poin).
 * Dulu kelola salesman hanya ada di tab "Sales & Poin" Pengaturan web.
 * Layar ini memakai service yang sudah ada (salesService.getSalesmen +
 * create/update/delete/toggle baru di sales.service.ts, endpoint backend
 * /api/salesmen yang sama seperti web).
 *
 * WS-8 (25 Nov 2026) — desain ulang tampilan: tabel rapi + filter /
 * pencarian + ringkasan total, disesuaikan layar HP. LOGIKA TIDAK
 * BERUBAH: semua aksi (tambah/ubah/hapus/toggle/fee/detail) sama seperti
 * sebelumnya; angka Total Penjualan & Total Fee dihitung SERVER (daftar
 * /api/salesmen kini mengirim totalSales/totalFee per salesman) — APK
 * hanya menampilkan. Aksen visual: merah gelap #7F1D1D, latar putih /
 * abu terang. Tombol utama memakai warna aksen solid, bukan gradien
 * biru-ungu global (komponen GradientButton tidak diubah).
 *
 * WS-3 (26 Nov 2026, paket perbaikan APK ke-2) — samakan tampilan
 * dengan TransactionHistoryScreen ("itu bagus dan keren"): baris tabel
 * satu baris per salesman (Nama | Trx | Penjualan | Fee), teks singkat
 * (angka tanpa "Rp", tanpa baris aksi di tiap baris), zebra striping,
 * dan info lengkap + semua aksi (Detail/Ubah/Hapus/toggle status/
 * override fee) pindah ke modal detail layar penuh seperti detail
 * history. Filter & urutan tetap sama, hanya tampilannya dirapikan.
 * LOGIKA TETAP TIDAK BERUBAH.
 *
 * Aturan akses (server tetap yang memutuskan; UI hanya menyembunyikan):
 * - Baca daftar: KASIR+ (GET /api/salesmen).
 * - Tulis (tambah/ubah/nonaktifkan/hapus): SUPER_ADMIN saja.
 * Salesman tercatat internal di penjualan — TIDAK PERNAH dicetak di
 * invoice/struk/surat jalan.
 *
 * Fee salesman (24 Nov 2026, APK fee) — sama dengan web
 * (/dashboard/salesmen): tap baris membuka detail salesman
 * (transaksi + TOTAL penjualan + TOTAL fee, dihitung server), kartu
 * pengaturan fee global (saklar + persen, default MATI, 2%), dan
 * SUPER_ADMIN bisa mengubah fee per invoice di dalam detail.
 * Aturan fee: global MATI = fee Rp0 semua invoice; fee =
 * floor(grandTotal x persen / 100). Fee TIDAK PERNAH dicetak di invoice.
 */
import React, { useState, useCallback, useMemo } from 'react';
import { View, Text, StyleSheet, FlatList, TouchableOpacity, TextInput, ActivityIndicator, RefreshControl, Modal, ScrollView, Alert, Switch, KeyboardAvoidingView, Platform, type ViewStyle } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect } from '@react-navigation/native';
import { Colors, FontSize, FontWeight, BorderRadius, Spacing } from '../constants/theme';
import { GlassCard } from '../components/ui';
import { salesService } from '../services/sales.service';
import type { Salesman, SalesmanDetail, SalesmanDetailSaleRow } from '../types';
import { useAuthStore } from '../stores/auth.store';
import { AppToast } from '../utils/toast';
import { parseQuantity } from '../utils/moneyInput';

// Aksen visual WS-8 — merah gelap, sama dengan halaman web.
const ACCENT = '#7F1D1D';

// Tombol utama lokal (aksen solid). Dipakai di layar ini saja supaya
// GradientButton global (gradien biru-ungu) tidak perlu diubah.
const AccentButton: React.FC<{ title: string; onPress: () => void; disabled?: boolean; style?: ViewStyle }> = ({
  title,
  onPress,
  disabled,
  style,
}) => (
  <TouchableOpacity
    onPress={onPress}
    disabled={disabled}
    activeOpacity={0.8}
    style={[styles.accentButton, disabled && styles.accentButtonDisabled, style]}
  >
    <Text style={styles.accentButtonText}>{title}</Text>
  </TouchableOpacity>
);

type StatusFilter = 'ALL' | 'ACTIVE' | 'INACTIVE';
type SortKey = 'name' | 'sales' | 'fee' | 'count';

export const SalesmenScreen: React.FC = () => {
  const isSuperAdmin = useAuthStore((state) => state.isSuperAdmin());
  const hasMinRole = useAuthStore((state) => state.hasMinRole);
  const canRead = hasMinRole('KASIR');

  const [salesmen, setSalesmen] = useState<Salesman[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  // UI-007 (kat. D): gagal muat jangan tampil daftar kosong palsu —
  // tampilkan pesan gagal + tombol "Coba Lagi".
  const [loadError, setLoadError] = useState(false);

  const [showForm, setShowForm] = useState(false);
  const [formData, setFormData] = useState<Partial<Salesman>>({});
  const [saving, setSaving] = useState(false);

  // Filter & urutan tampilan (hanya di sisi klien — tidak mengubah data).
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('ALL');
  const [sortKey, setSortKey] = useState<SortKey>('name');

  // Pengaturan fee global (24 Nov 2026): default MATI, persen default 2%.
  // Hanya SUPER_ADMIN yang bisa mengubah (server yang memutuskan);
  // KASIR+ hanya melihat statusnya.
  const [feeEnabled, setFeeEnabled] = useState(false);
  const [feePercent, setFeePercent] = useState(2);
  const [feePercentDraft, setFeePercentDraft] = useState('2');
  const [feeLoading, setFeeLoading] = useState(true);
  const [feeSaving, setFeeSaving] = useState(false);
  // UI-007 (kat. B): saklar & persen fee mengubah draf di layar, tapi
  // baru tersimpan saat "Simpan Fee" ditekan — tandai "Belum tersimpan"
  // supaya pengguna tidak mengira perubahan langsung berlaku.
  const [feeDirty, setFeeDirty] = useState(false);

  // Detail salesman (24 Nov 2026): modal mengikuti pola web
  // (SalesmanDetailModal) — angka dihitung server, APK hanya tampil.
  const [detailSalesman, setDetailSalesman] = useState<Salesman | null>(null);
  const [detail, setDetail] = useState<SalesmanDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState('');
  const [savingSaleId, setSavingSaleId] = useState<string | null>(null);
  const [rowMessage, setRowMessage] = useState('');
  // UI-007 (kat. B): riwayat penjualan salesman dibatasi 50 baris per
  // halaman supaya daftar yang sangat panjang tidak dirender sekaligus.
  const [visibleSalesCount, setVisibleSalesCount] = useState(50);
  // Draft override per baris: enabled "global" | "on" | "off",
  // percent "" = ikut persen global.
  const [drafts, setDrafts] = useState<Record<string, { enabled: string; percent: string }>>({});

  const loadData = useCallback(async (isRefresh = false) => {
    if (!canRead) { setLoading(false); setFeeLoading(false); return; }
    if (isRefresh) setRefreshing(true);
    else setLoading(true);
    setLoadError(false);
    try {
      // false = semua salesman (termasuk nonaktif), supaya SUPER_ADMIN
      // bisa mengaktifkan kembali yang dinonaktifkan.
      const res = await salesService.getSalesmen(false);
      if (res.success && Array.isArray(res.data)) {
        setSalesmen(res.data);
      } else if (!res.success) {
        setLoadError(true);
        AppToast.error('Gagal', res.error || 'Gagal memuat daftar salesman');
      }
    } catch (e) {
      console.warn('[SALESMEN] Error loading salesmen:', e);
      setLoadError(true);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
    // Pengaturan fee global — dimuat terpisah supaya gagalnya fee tidak
    // menghalangi daftar salesman.
    try {
      const feeRes = await salesService.getSalesmanFeeSetting();
      if (feeRes.success && feeRes.data) {
        setFeeEnabled(feeRes.data.enabled);
        setFeePercent(feeRes.data.percent);
        setFeePercentDraft(String(feeRes.data.percent));
        setFeeDirty(false);
      } else if (!feeRes.success) {
        AppToast.error('Gagal', feeRes.error || 'Gagal memuat pengaturan fee');
      }
    } catch (e) {
      console.warn('[SALESMEN] Error loading fee setting:', e);
    } finally {
      setFeeLoading(false);
    }
  }, [canRead]);

  const handleSaveFeeSetting = async () => {
    // Ronde 3 (M-12): guard di fungsi, bukan hanya prop disabled —
    // dua ketukan cepat sebelum re-render tidak boleh menjalankan
    // handler 2x (bisa bikin data master ganda).
    if (feeSaving) return;
    // Ronde 3 (F-13): parseInt memotong diam-diam — "10.9" jadi 10 dan
    // "10abc" jadi 10. Tolak pecahan/teks campuran dengan pesan jelas.
    const percent = parseQuantity(feePercentDraft);
    if (percent === null || !Number.isInteger(percent) || percent < 0 || percent > 100) {
      AppToast.error('Gagal', 'Persen fee harus bilangan bulat 0–100');
      return;
    }
    setFeeSaving(true);
    try {
      const res = await salesService.updateSalesmanFeeSetting({ enabled: feeEnabled, percent });
      if (res.success && res.data) {
        setFeeEnabled(res.data.enabled);
        setFeePercent(res.data.percent);
        setFeePercentDraft(String(res.data.percent));
        setFeeDirty(false);
        AppToast.success('Sukses', feeEnabled ? `Fee salesman diaktifkan: ${percent}% per invoice.` : 'Fee salesman dimatikan — semua invoice kini fee Rp0.');
      } else {
        AppToast.error('Gagal', res.error || 'Gagal menyimpan pengaturan fee');
      }
    } catch {
      AppToast.error('Error', 'Terjadi kesalahan sistem');
    } finally {
      setFeeSaving(false);
    }
  };

  const formatCurrency = (value: number) => `Rp ${value.toLocaleString('id-ID')}`;
  // Angka polos tanpa "Rp" untuk sel tabel (seperti kolom Total di
  // History) — kepala tabel sudah menulis "(Rp)".
  const formatPlain = (value: number) => value.toLocaleString('id-ID');

  const formatShortDate = (value: string) =>
    new Date(value).toLocaleString('id-ID', {
      day: 'numeric', month: 'short', year: 'numeric',
      hour: '2-digit', minute: '2-digit',
    });

  const openDetail = async (salesman: Salesman) => {
    setDetailSalesman(salesman);
    setDetail(null);
    setDetailError('');
    setRowMessage('');
    setVisibleSalesCount(50);
    setDetailLoading(true);
    try {
      const res = await salesService.getSalesmanDetail(salesman.id);
      if (res.success && res.data) {
        setDetail(res.data);
        const nextDrafts: Record<string, { enabled: string; percent: string }> = {};
        for (const row of res.data.sales) {
          nextDrafts[row.id] = {
            enabled: row.feeEnabledOverride === null ? 'global' : row.feeEnabledOverride ? 'on' : 'off',
            percent: row.feePercentOverride === null ? '' : String(row.feePercentOverride),
          };
        }
        setDrafts(nextDrafts);
      } else {
        setDetailError(res.error || 'Gagal memuat detail salesman');
      }
    } catch {
      setDetailError('Gagal memuat detail salesman');
    } finally {
      setDetailLoading(false);
    }
  };

  const reloadDetail = async () => {
    if (detailSalesman) await openDetail(detailSalesman);
  };

  // Pilihan "fee invoice ini" (Ikut global / Aktif / Nonaktif) langsung
  // tersimpan saat dipilih — sama seperti web.
  const handleOverrideEnabled = async (saleId: string, value: string) => {
    const draft = { ...(drafts[saleId] || { enabled: 'global', percent: '' }), enabled: value };
    setDrafts((prev) => ({ ...prev, [saleId]: draft }));
    setSavingSaleId(saleId);
    setRowMessage('');
    try {
      const res = await salesService.updateSaleFeeOverride(saleId, {
        enabled: value === 'global' ? null : value === 'on',
      });
      setRowMessage(res.success ? 'Pengaturan fee invoice disimpan.' : res.error || 'Gagal menyimpan pengaturan fee invoice.');
      await reloadDetail();
    } catch {
      setRowMessage('Gagal menyimpan pengaturan fee invoice.');
    } finally {
      setSavingSaleId(null);
    }
  };

  // Persen khusus invoice disimpan lewat tombol ✓. Kosong = ikut global.
  const handlePercentSave = async (saleId: string) => {
    const draft = drafts[saleId] || { enabled: 'global', percent: '' };
    const raw = draft.percent.trim();
    if (raw === '') {
      setSavingSaleId(saleId);
      try {
        const res = await salesService.updateSaleFeeOverride(saleId, { percent: null });
        setRowMessage(res.success ? 'Persen fee invoice kembali ikut global.' : res.error || 'Gagal menyimpan persen fee invoice.');
        await reloadDetail();
      } catch {
        setRowMessage('Gagal menyimpan persen fee invoice.');
      } finally {
        setSavingSaleId(null);
      }
      return;
    }
    // Ronde 3 (F-13): parseInt memotong diam-diam — "10.9" jadi 10.
    const percent = parseQuantity(raw);
    if (percent === null || !Number.isInteger(percent) || percent < 0 || percent > 100) {
      setRowMessage('Persen fee harus bilangan bulat 0–100.');
      return;
    }
    setSavingSaleId(saleId);
    setRowMessage('');
    try {
      const res = await salesService.updateSaleFeeOverride(saleId, { percent });
      setRowMessage(res.success ? 'Persen fee invoice disimpan.' : res.error || 'Gagal menyimpan persen fee invoice.');
      await reloadDetail();
    } catch {
      setRowMessage('Gagal menyimpan persen fee invoice.');
    } finally {
      setSavingSaleId(null);
    }
  };

  useFocusEffect(
    useCallback(() => {
      loadData();
    }, [loadData])
  );

  const onRefresh = () => loadData(true);

  const openAddForm = () => {
    setFormData({ name: '', phone: '' });
    setShowForm(true);
  };

  const openEditForm = (salesman: Salesman) => {
    setFormData({ ...salesman });
    setShowForm(true);
  };

  const handleSave = async () => {
    // Ronde 3 (M-12): guard di fungsi, bukan hanya prop disabled —
    // dua ketukan cepat sebelum re-render tidak boleh menjalankan
    // handler 2x (bisa bikin data master ganda).
    if (saving) return;
    if (!formData.name?.trim()) {
      AppToast.error('Error', 'Nama salesman wajib diisi');
      return;
    }
    setSaving(true);
    try {
      const payload = { name: formData.name.trim(), phone: formData.phone?.trim() || null };
      const res = formData.id
        ? await salesService.updateSalesman(formData.id, payload)
        : await salesService.createSalesman(payload);
      if (res.success) {
        AppToast.success('Sukses', formData.id ? 'Salesman berhasil diperbarui' : 'Salesman berhasil ditambahkan');
        setShowForm(false);
        loadData();
      } else {
        AppToast.error('Gagal', res.error || 'Gagal menyimpan salesman');
      }
    } catch {
      AppToast.error('Error', 'Terjadi kesalahan sistem');
    } finally {
      setSaving(false);
    }
  };

  // UI-007 (kat. B): toggle langsung mengubah status di server, jadi
  // minta konfirmasi dulu supaya tidak berubah karena ketukan tak sengaja.
  const handleToggle = (salesman: Salesman) => {
    Alert.alert(
      'Ubah Status Salesman',
      salesman.isActive
        ? `Nonaktifkan salesman "${salesman.name}"? Salesman nonaktif tidak bisa dipilih di POS.`
        : `Aktifkan kembali salesman "${salesman.name}"?`,
      [
        { text: 'Batal', style: 'cancel' },
        {
          text: salesman.isActive ? 'Nonaktifkan' : 'Aktifkan',
          onPress: async () => {
            const res = await salesService.toggleSalesmanStatus(salesman);
            if (res.success) {
              AppToast.success('Sukses', res.data?.isActive ? `"${salesman.name}" diaktifkan` : `"${salesman.name}" dinonaktifkan`);
              // Sinkronkan tampilan modal detail yang sedang terbuka (WS-3:
              // toggle kini dipanggil dari dalam modal detail).
              setDetailSalesman((prev) =>
                prev && prev.id === salesman.id ? { ...prev, isActive: res.data?.isActive ?? !salesman.isActive } : prev
              );
              loadData();
            } else {
              AppToast.error('Gagal', res.error || 'Gagal mengubah status salesman');
            }
          },
        },
      ]
    );
  };

  const handleDelete = (salesman: Salesman) => {
    Alert.alert(
      'Hapus Salesman',
      `Hapus salesman "${salesman.name}"? Salesman yang sudah tercatat di penjualan tidak bisa dihapus.`,
      [
        { text: 'Batal', style: 'cancel' },
        {
          text: 'Hapus',
          style: 'destructive',
          onPress: async () => {
            const res = await salesService.deleteSalesman(salesman.id);
            if (res.success) {
              AppToast.success('Sukses', 'Salesman berhasil dihapus');
              loadData();
            } else {
              AppToast.error('Gagal', res.error || 'Gagal menghapus salesman');
            }
          },
        },
      ]
    );
  };

  // ---------- Tampilan: filter + urutan + total (klien saja) ----------
  const filteredSalesmen = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = salesmen.filter((s) => {
      if (statusFilter === 'ACTIVE' && !s.isActive) return false;
      if (statusFilter === 'INACTIVE' && s.isActive) return false;
      if (q && !s.name.toLowerCase().includes(q) && !(s.phone || '').toLowerCase().includes(q)) return false;
      return true;
    });
    switch (sortKey) {
      case 'sales':
        return [...list].sort((a, b) => (b.totalSales ?? 0) - (a.totalSales ?? 0));
      case 'fee':
        return [...list].sort((a, b) => (b.totalFee ?? 0) - (a.totalFee ?? 0));
      case 'count':
        return [...list].sort((a, b) => (b.salesCount ?? 0) - (a.salesCount ?? 0));
      case 'name':
      default:
        return [...list].sort((a, b) => a.name.localeCompare(b.name, 'id-ID'));
    }
  }, [salesmen, search, statusFilter, sortKey]);

  // Total mengikuti filter yang sedang aktif.
  const totals = useMemo(() => ({
    count: filteredSalesmen.length,
    activeCount: filteredSalesmen.filter((s) => s.isActive).length,
    salesCount: filteredSalesmen.reduce((sum, s) => sum + (s.salesCount ?? 0), 0),
    totalSales: filteredSalesmen.reduce((sum, s) => sum + (s.totalSales ?? 0), 0),
    totalFee: filteredSalesmen.reduce((sum, s) => sum + (s.totalFee ?? 0), 0),
  }), [filteredSalesmen]);

  if (!canRead) {
    return (
      <SafeAreaView style={styles.container}>
        <View style={styles.centerBox}>
          <Ionicons name="lock-closed-outline" size={48} color={Colors.textTertiary} style={{ marginBottom: 8 }} />
          <Text style={styles.emptyText}>Halaman ini hanya untuk KASIR ke atas.</Text>
        </View>
      </SafeAreaView>
    );
  }

  const statusChips: { key: StatusFilter; label: string }[] = [
    { key: 'ALL', label: 'Semua' },
    { key: 'ACTIVE', label: 'Aktif' },
    { key: 'INACTIVE', label: 'Nonaktif' },
  ];
  const sortChips: { key: SortKey; label: string }[] = [
    { key: 'name', label: 'Nama A–Z' },
    { key: 'sales', label: 'Penjualan ↓' },
    { key: 'fee', label: 'Fee ↓' },
    { key: 'count', label: 'Transaksi ↓' },
  ];

  // Baris tabel ala History: satu baris, teks singkat, tap = detail.
  // No. HP, status & tombol aksi pindah ke modal detail (WS-3).
  const renderItem = ({ item, index }: { item: Salesman; index: number }) => {
    const isEven = index % 2 === 0;
    return (
      <TouchableOpacity
        onPress={() => openDetail(item)}
        activeOpacity={0.7}
        style={[styles.tableRow, isEven && styles.tableRowEven]}
      >
        <View style={[styles.colName, styles.nameCell]}>
          <View style={[styles.statusDot, { backgroundColor: item.isActive ? Colors.success : Colors.textTertiary }]} />
          <Text style={styles.nameText} numberOfLines={1}>{item.name}</Text>
          {/* Badge teks "Nonaktif" — jangan hanya mengandalkan warna titik. */}
          {!item.isActive && (
            <View style={styles.inactiveBadge}>
              <Text style={styles.inactiveBadgeText} numberOfLines={1}>Nonaktif</Text>
            </View>
          )}
        </View>
        <Text style={[styles.tableCell, styles.colTrx]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.75}>{item.salesCount ?? 0}</Text>
        <Text style={[styles.tableCell, styles.colMoney]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.75}>{formatPlain(item.totalSales ?? 0)}</Text>
        <Text style={[styles.tableCell, styles.colMoney, styles.feeText]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.75}>{formatPlain(item.totalFee ?? 0)}</Text>
      </TouchableOpacity>
    );
  };

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.header}>
        <Text style={styles.title}>Salesman</Text>
        <Text style={styles.subtitle}>
          {isSuperAdmin ? 'Kelola salesman — dipilih per transaksi di POS' : 'Daftar salesman (hanya lihat)'}
        </Text>
      </View>

      {/* Pengaturan fee salesman (24 Nov 2026) — sama dengan kartu fee
          di halaman Salesman web. SUPER_ADMIN bisa mengubah; KASIR+
          hanya melihat statusnya. */}
      <View style={styles.feeCard}>
        <View style={styles.feeCardHeader}>
          <Ionicons name="pricetag-outline" size={18} color={ACCENT} />
          <Text style={styles.feeCardTitle} numberOfLines={1}>Fee Salesman (per invoice)</Text>
          <Text style={styles.feeStatusText} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8}>
            {feeLoading ? '…' : feeEnabled ? `Aktif ${feePercent}%` : 'Nonaktif'}
          </Text>
        </View>
        {feeLoading ? (
          <Text style={styles.sub}>Memuat pengaturan fee…</Text>
        ) : isSuperAdmin ? (
          <>
            <View style={styles.feeRow}>
              <Text style={styles.feeLabel}>Fee salesman aktif</Text>
              <Switch
                value={feeEnabled}
                onValueChange={(v) => { setFeeEnabled(v); setFeeDirty(true); }}
                trackColor={{ false: '#D1D5DB', true: ACCENT }}
                accessibilityRole="switch"
                accessibilityLabel="Fee salesman aktif"
                accessibilityState={{ checked: feeEnabled }}
              />
            </View>
            <View style={styles.feeRow}>
              <Text style={styles.feeLabel}>Persen fee (%)</Text>
              <TextInput
                style={[styles.input, styles.feePercentInput]}
                value={feePercentDraft}
                onChangeText={(t) => { setFeePercentDraft(t); setFeeDirty(true); }}
                keyboardType="number-pad"
                maxLength={3}
                placeholder="2"
                placeholderTextColor={Colors.textTertiary}
                returnKeyType="done"
              />
            </View>
            {feeDirty && (
              <Text style={styles.unsavedText}>Belum tersimpan — tekan "Simpan Fee".</Text>
            )}
            <AccentButton
              title={feeSaving ? 'Menyimpan…' : 'Simpan Fee'}
              onPress={handleSaveFeeSetting}
              disabled={feeSaving}
              style={{ marginTop: 8 }}
            />
            <Text style={styles.feeNote}>
              Fee = floor(total × persen / 100) per invoice. Fee nonaktif = Rp0 semua invoice. Fee tidak dicetak di invoice.
            </Text>
          </>
        ) : (
          <Text style={styles.sub}>
            Fee salesman saat ini: {feeEnabled ? `AKTIF — ${feePercent}% per invoice` : 'NONAKTIF — fee Rp0'}.
          </Text>
        )}
      </View>

      {/* Pencarian + chip filter/urutan — pola History (bar pencarian
          + strip chip), bukan kartu terpisah. */}
      <View style={styles.searchBar}>
        <View style={styles.searchWrapper}>
          <Ionicons name="search-outline" size={18} color={Colors.textTertiary} />
          <TextInput
            style={styles.searchInput}
            value={search}
            onChangeText={setSearch}
            placeholder="Cari nama / no. HP…"
            placeholderTextColor={Colors.textTertiary}
            returnKeyType="search"
          />
          {search ? (
            <TouchableOpacity
              onPress={() => setSearch('')}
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
        {statusChips.map((chip) => (
          <TouchableOpacity
            key={chip.key}
            onPress={() => setStatusFilter(chip.key)}
            style={[styles.chip, statusFilter === chip.key && styles.chipActive]}
          >
            <Text style={[styles.chipText, statusFilter === chip.key && styles.chipTextActive]}>{chip.label}</Text>
          </TouchableOpacity>
        ))}
        <View style={styles.chipDivider} />
        {sortChips.map((chip) => (
          <TouchableOpacity
            key={chip.key}
            onPress={() => setSortKey(chip.key)}
            style={[styles.chip, sortKey === chip.key && styles.chipActive]}
          >
            <Text style={[styles.chipText, sortKey === chip.key && styles.chipTextActive]}>{chip.label}</Text>
          </TouchableOpacity>
        ))}
      </ScrollView>
      <Text style={styles.resultCount}>
        Menampilkan {filteredSalesmen.length} dari {salesmen.length} salesman
      </Text>

      {loading ? (
        <View style={styles.centerBox}>
          <ActivityIndicator size="large" color={ACCENT} />
        </View>
      ) : loadError && salesmen.length === 0 ? (
        <View style={styles.emptyBox}>
          <Ionicons name="cloud-offline-outline" size={48} color={Colors.textTertiary} />
          <Text style={styles.emptyTitle}>Gagal memuat salesman</Text>
          <Text style={styles.emptyDesc}>Periksa koneksi internet, lalu coba lagi.</Text>
          <AccentButton title="Coba Lagi" onPress={() => loadData()} style={{ marginTop: 12 }} />
        </View>
      ) : (
        <View style={styles.tableContainer}>
          {/* Ringkasan total — mengikuti filter yang aktif (label + angka saja) */}
          <View style={styles.summaryRow}>
            <View style={styles.summaryBox}>
              <Text style={styles.summaryLabel} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8}>Aktif</Text>
              <Text style={styles.summaryValue} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7}>{totals.activeCount}/{totals.count}</Text>
            </View>
            <View style={styles.summaryBox}>
              <Text style={styles.summaryLabel} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8}>Total Penjualan</Text>
              <Text style={[styles.summaryValue, { fontSize: FontSize.sm }]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7}>{formatCurrency(totals.totalSales)}</Text>
            </View>
            <View style={styles.summaryBox}>
              <Text style={styles.summaryLabel} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8}>Total Fee</Text>
              <Text style={[styles.summaryValue, { fontSize: FontSize.sm, color: ACCENT }]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7}>{formatCurrency(totals.totalFee)}</Text>
            </View>
          </View>

          {/* Kepala tabel — sama seperti History */}
          <View style={styles.tableHeader}>
            <Text style={[styles.tableHeaderText, styles.colName]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.75}>Salesman</Text>
            <Text style={[styles.tableHeaderText, styles.colTrx, { textAlign: 'right' }]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.75}>Trx</Text>
            <Text style={[styles.tableHeaderText, styles.colMoney, { textAlign: 'right' }]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.75}>Penjualan (Rp)</Text>
            <Text style={[styles.tableHeaderText, styles.colMoney, { textAlign: 'right' }]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.75}>Fee (Rp)</Text>
          </View>

          <FlatList
            data={filteredSalesmen}
            keyExtractor={(item) => item.id}
            renderItem={renderItem}
            contentContainerStyle={styles.listContent}
            refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={ACCENT} />}
            removeClippedSubviews={true}
            initialNumToRender={15}
            maxToRenderPerBatch={10}
            windowSize={5}
            ListFooterComponent={
              filteredSalesmen.length > 0 ? (
                <View style={[styles.tableRow, styles.tableFooter]}>
                  <Text style={[styles.footerCell, styles.colName]} numberOfLines={1}>TOTAL</Text>
                  <Text style={[styles.footerCell, styles.colTrx, { textAlign: 'right' }]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.75}>{totals.salesCount}</Text>
                  <Text style={[styles.footerCell, styles.colMoney, { textAlign: 'right' }]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.75}>{formatPlain(totals.totalSales)}</Text>
                  <Text style={[styles.footerCell, styles.colMoney, { textAlign: 'right', color: ACCENT }]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.75}>{formatPlain(totals.totalFee)}</Text>
                </View>
              ) : null
            }
            ListEmptyComponent={
              <View style={styles.emptyBox}>
                <Ionicons name="people-outline" size={48} color={Colors.textTertiary} style={{ marginBottom: 8 }} />
                <Text style={styles.emptyTitle}>
                  {salesmen.length === 0 ? 'Belum ada salesman' : 'Tidak ada salesman yang cocok dengan filter'}
                </Text>
                <Text style={styles.emptyDesc}>
                  {salesmen.length === 0
                    ? 'Salesman yang ditambahkan akan tampil di sini.'
                    : 'Coba kata kunci, filter status, atau urutan yang lain.'}
                </Text>
              </View>
            }
          />
        </View>
      )}

      {isSuperAdmin && (
        <TouchableOpacity
          style={styles.fab}
          onPress={openAddForm}
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          accessibilityRole="button"
          accessibilityLabel="Tambah salesman baru"
        >
          <Ionicons name="add" size={30} color="#FFF" />
        </TouchableOpacity>
      )}

      {/* ── MODAL DETAIL SALESMAN (WS-3): layar penuh ala detail
          History. Semua info & aksi yang dulu ada di tiap baris
          (no. HP, status + toggle, Detail/Ubah/Hapus, override fee)
          pindah ke sini. ── */}
      <Modal visible={detailSalesman !== null} animationType="slide" onRequestClose={() => setDetailSalesman(null)}>
        <SafeAreaView style={styles.detailContainer}>
          <View style={styles.detailHeader}>
            <TouchableOpacity
              onPress={() => setDetailSalesman(null)}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              accessibilityRole="button"
              accessibilityLabel="Kembali"
            >
              <Ionicons name="arrow-back" size={24} color={Colors.textPrimary} />
            </TouchableOpacity>
            <Text style={styles.detailHeaderTitle} numberOfLines={1}>Detail Salesman</Text>
            <TouchableOpacity
              onPress={() => setDetailSalesman(null)}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              accessibilityRole="button"
              accessibilityLabel="Tutup detail salesman"
            >
              <Ionicons name="close" size={24} color={Colors.textPrimary} />
            </TouchableOpacity>
          </View>

          <ScrollView style={{ flex: 1 }} contentContainerStyle={[styles.detailContent, { flexGrow: 1 }]} keyboardShouldPersistTaps="handled">
            {detailSalesman && (
              <GlassCard padding={16} style={styles.detailSection}>
                <Text style={styles.detailName} numberOfLines={2}>{detailSalesman.name}</Text>
                <View style={styles.detailRow}>
                  <Text style={styles.detailLabel}>No. HP</Text>
                  <Text style={styles.detailValue} numberOfLines={1}>{detailSalesman.phone || '-'}</Text>
                </View>
                <View style={styles.detailRow}>
                  <Text style={styles.detailLabel}>Status</Text>
                  <View style={[styles.statusBadge, { backgroundColor: detailSalesman.isActive ? Colors.successLight : 'rgba(0,0,0,0.05)' }]}>
                    <Text style={[styles.statusText, { color: detailSalesman.isActive ? Colors.success : Colors.textTertiary }]}>
                      {detailSalesman.isActive ? 'Aktif' : 'Nonaktif'}
                    </Text>
                  </View>
                </View>
                {detail?.feeSetting && (
                  <View style={styles.detailRow}>
                    <Text style={styles.detailLabel}>Fee global</Text>
                    <Text style={[styles.detailValue, { color: ACCENT }]}>
                      {detail.feeSetting.enabled ? `Aktif ${detail.feeSetting.percent}%` : 'Nonaktif (fee Rp0)'}
                    </Text>
                  </View>
                )}
                {isSuperAdmin && (
                  <TouchableOpacity
                    style={styles.toggleBtn}
                    onPress={() => handleToggle(detailSalesman)}
                    hitSlop={{ top: 4, bottom: 4, left: 4, right: 4 }}
                    accessibilityRole="button"
                    accessibilityLabel={detailSalesman.isActive ? 'Nonaktifkan salesman' : 'Aktifkan salesman'}
                  >
                    <Ionicons name="swap-horizontal-outline" size={16} color={ACCENT} />
                    <Text style={styles.toggleBtnText}>
                      {detailSalesman.isActive ? 'Nonaktifkan salesman' : 'Aktifkan salesman'}
                    </Text>
                  </TouchableOpacity>
                )}
              </GlassCard>
            )}

            {detailLoading ? (
              <View style={[styles.centerBox, { paddingVertical: 32 }]}>
                <ActivityIndicator size="large" color={ACCENT} />
              </View>
            ) : detailError ? (
              <View style={{ paddingVertical: 16 }}>
                <Text style={[styles.sub, { color: Colors.error }]}>{detailError}</Text>
                <AccentButton title="Coba Lagi" onPress={reloadDetail} style={{ marginTop: 12 }} />
              </View>
            ) : detail ? (
              <>
                <View style={styles.totalsRow}>
                  <View style={styles.totalBox}>
                    <Text style={styles.totalLabel} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8}>Transaksi</Text>
                    <Text style={styles.totalValue} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7}>{detail.salesCount}</Text>
                  </View>
                  <View style={styles.totalBox}>
                    <Text style={styles.totalLabel} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8}>Total Penjualan</Text>
                    <Text style={styles.totalValueSmall} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7}>{formatCurrency(detail.totalSales)}</Text>
                  </View>
                  <View style={styles.totalBox}>
                    <Text style={styles.totalLabel} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8}>Total Fee</Text>
                    <Text style={[styles.totalValueSmall, { color: ACCENT }]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7}>{formatCurrency(detail.totalFee)}</Text>
                  </View>
                </View>
                {!detail.feeSetting.enabled && (
                  <Text style={styles.feeNote}>
                    Fee global sedang NONAKTIF, jadi fee semua invoice Rp0.
                  </Text>
                )}
                <Text style={styles.itemsLabel}>Riwayat Transaksi</Text>
                {detail.sales.length === 0 ? (
                  <Text style={styles.sub}>Belum ada transaksi untuk salesman ini</Text>
                ) : (
                  detail.sales.slice(0, visibleSalesCount).map((row: SalesmanDetailSaleRow) => {
                    const draft = drafts[row.id] || { enabled: 'global', percent: '' };
                    return (
                      <View key={row.id} style={styles.detailRowCard}>
                        <View style={styles.detailRowMain}>
                          <Text style={styles.detailInvoice} numberOfLines={1}>{row.invoiceNumber}</Text>
                          <Text style={styles.sub} numberOfLines={1}>{formatShortDate(row.saleDate)}</Text>
                          <Text style={styles.sub} numberOfLines={1}>{row.customerName} • {row.status}</Text>
                          <Text style={[styles.sub, { fontWeight: FontWeight.bold, color: Colors.textPrimary }]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8}>
                            {formatCurrency(row.grandTotal)}
                          </Text>
                          <Text style={[styles.sub, { color: ACCENT, fontWeight: FontWeight.bold }]} numberOfLines={2}>
                            Fee: {row.feeEnabled ? `${row.feePercent}%` : '0% (nonaktif)'}{row.feePercentOverride !== null ? ' (khusus invoice)' : ''} = {formatCurrency(row.feeAmount)}
                          </Text>
                        </View>
                        {isSuperAdmin && (
                          <View style={styles.overrideBox}>
                            <View style={styles.overrideBtns}>
                              {(['global', 'on', 'off'] as const).map((opt) => (
                                <TouchableOpacity
                                  key={opt}
                                  disabled={savingSaleId === row.id}
                                  onPress={() => handleOverrideEnabled(row.id, opt)}
                                  style={[styles.overrideBtn, draft.enabled === opt && styles.overrideBtnActive]}
                                >
                                  <Text style={[styles.overrideBtnText, draft.enabled === opt && styles.overrideBtnTextActive]}>
                                    {opt === 'global' ? 'Ikut global' : opt === 'on' ? 'Fee aktif' : 'Fee nonaktif'}
                                  </Text>
                                </TouchableOpacity>
                              ))}
                            </View>
                            <View style={styles.overridePercentRow}>
                              <TextInput
                                style={[styles.input, styles.feePercentInput]}
                                value={draft.percent}
                                onChangeText={(t) => setDrafts((prev) => ({ ...prev, [row.id]: { ...draft, percent: t } }))}
                                keyboardType="number-pad"
                                maxLength={3}
                                placeholder={`${detail.feeSetting.percent}%`}
                                placeholderTextColor={Colors.textTertiary}
                                editable={savingSaleId !== row.id}
                                returnKeyType="done"
                              />
                              <TouchableOpacity
                                style={styles.percentSaveBtn}
                                disabled={savingSaleId === row.id}
                                onPress={() => handlePercentSave(row.id)}
                                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                                accessibilityRole="button"
                                accessibilityLabel="Simpan persen fee invoice ini"
                              >
                                <Text style={styles.percentSaveText}>{savingSaleId === row.id ? '…' : '✓'}</Text>
                              </TouchableOpacity>
                            </View>
                            <Text style={styles.feeNote}>Persen kosong = ikut persen global.</Text>
                          </View>
                        )}
                      </View>
                    );
                  })
                )}
                {/* UI-007 (kat. B): muat riwayat bertahap, 50 baris sekali. */}
                {detail.sales.length > visibleSalesCount && (
                  <>
                    <Text style={[styles.sub, { textAlign: 'center' }]}>
                      Menampilkan {visibleSalesCount} dari {detail.sales.length} transaksi
                    </Text>
                    <AccentButton
                      title={`Muat Lebih (${detail.sales.length - visibleSalesCount} lagi)`}
                      onPress={() => setVisibleSalesCount((c) => c + 50)}
                      style={{ marginTop: 8 }}
                    />
                  </>
                )}
                {rowMessage ? <Text style={[styles.sub, { marginTop: 8 }]}>{rowMessage}</Text> : null}
                {isSuperAdmin && (
                  <Text style={styles.feeNote}>
                    Hanya SUPER_ADMIN yang bisa mengubah fee per invoice. &quot;Ikut global&quot; = invoice mengikuti saklar fee global; kalau saklar global nonaktif, fee invoice ini tetap Rp0.
                  </Text>
                )}
              </>
            ) : null}

            <View style={{ marginTop: Spacing.xl, marginBottom: Spacing['3xl'], gap: Spacing.md }}>
              {isSuperAdmin && detailSalesman && (
                <>
                  <AccentButton
                    title="Ubah Salesman"
                    onPress={() => { const s = detailSalesman; setDetailSalesman(null); openEditForm(s); }}
                  />
                  <TouchableOpacity
                    style={styles.dangerButton}
                    onPress={() => { const s = detailSalesman; setDetailSalesman(null); handleDelete(s); }}
                  >
                    <Text style={styles.dangerButtonText}>Hapus Salesman</Text>
                  </TouchableOpacity>
                </>
              )}
              <AccentButton title="Tutup" onPress={() => setDetailSalesman(null)} />
            </View>
          </ScrollView>
        </SafeAreaView>
      </Modal>

      <Modal visible={showForm} transparent animationType="fade" onRequestClose={() => setShowForm(false)}>
        <View style={styles.modalOverlay}>
          {/* UI-007 (kat. B): KeyboardAvoidingView — keyboard tidak lagi
              menutupi input bawah & tombol Simpan. */}
          <KeyboardAvoidingView
            style={styles.modalKav}
            behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          >
          <View style={styles.modalContent}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.85}>{formData.id ? 'Ubah Salesman' : 'Tambah Salesman'}</Text>
              <TouchableOpacity
                onPress={() => setShowForm(false)}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                accessibilityRole="button"
                accessibilityLabel="Tutup formulir salesman"
              >
                <Ionicons name="close" size={24} color={Colors.textPrimary} />
              </TouchableOpacity>
            </View>
            <ScrollView style={{ flex: 1, padding: 16 }} contentContainerStyle={{ flexGrow: 1, paddingBottom: 24 }} keyboardShouldPersistTaps="handled">
              <Text style={styles.inputLabel}>Nama Salesman <Text style={{ color: Colors.error }}>*</Text></Text>
              <TextInput
                style={styles.input}
                value={formData.name || ''}
                onChangeText={(t) => setFormData((p) => ({ ...p, name: t }))}
                placeholder="Nama salesman"
                placeholderTextColor={Colors.textTertiary}
                maxLength={100}
                returnKeyType="next"
              />
              <Text style={styles.inputLabel}>No. HP (opsional)</Text>
              <TextInput
                style={styles.input}
                value={formData.phone || ''}
                onChangeText={(t) => setFormData((p) => ({ ...p, phone: t }))}
                placeholder="08xxxxxxxxxx"
                placeholderTextColor={Colors.textTertiary}
                keyboardType="phone-pad"
                maxLength={30}
                returnKeyType="done"
              />
              <AccentButton
                title={saving ? 'Menyimpan…' : 'Simpan'}
                onPress={handleSave}
                disabled={saving}
                style={{ marginTop: 16, marginBottom: 24 }}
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
  header: { padding: Spacing.lg, paddingBottom: Spacing.sm, backgroundColor: Colors.surface, borderBottomWidth: 1, borderColor: Colors.border },
  title: { fontSize: FontSize.lg, fontWeight: FontWeight.bold, color: Colors.textPrimary },
  subtitle: { fontSize: FontSize.sm, color: Colors.textSecondary, marginTop: 4 },
  centerBox: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
  emptyText: { fontSize: FontSize.sm, color: Colors.textTertiary, textAlign: 'center' },
  // Kotak kosong/gagal — pola TransactionHistoryScreen.
  emptyBox: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 48, gap: 12 },
  emptyTitle: { fontSize: FontSize.lg, fontWeight: FontWeight.bold, color: Colors.textPrimary, textAlign: 'center' },
  emptyDesc: { fontSize: FontSize.sm, color: Colors.textSecondary, textAlign: 'center' },
  // Teks "Belum tersimpan" untuk draf fee yang belum ditekan Simpan.
  unsavedText: { fontSize: FontSize.xs, color: Colors.warning, fontWeight: FontWeight.semibold, marginTop: 8 },
  // Tombol utama lokal (aksen #7F1D1D, solid).
  accentButton: {
    backgroundColor: ACCENT, borderRadius: BorderRadius.md,
    paddingVertical: 12, paddingHorizontal: 20,
    alignItems: 'center', justifyContent: 'center',
  },
  accentButtonDisabled: { opacity: 0.5 },
  accentButtonText: { color: '#FFFFFF', fontSize: FontSize.md, fontWeight: FontWeight.semibold },
  dangerButton: {
    borderWidth: 1, borderColor: Colors.error, borderRadius: BorderRadius.md,
    paddingVertical: 12, paddingHorizontal: 20, alignItems: 'center', justifyContent: 'center',
  },
  dangerButtonText: { color: Colors.error, fontSize: FontSize.md, fontWeight: FontWeight.semibold },
  // Ringkasan total (3 kotak, label + angka saja).
  summaryRow: { flexDirection: 'row', gap: 8, paddingHorizontal: 12, paddingTop: 12, paddingBottom: 4 },
  summaryBox: {
    flex: 1, minWidth: 0, backgroundColor: Colors.surface, borderRadius: BorderRadius.md,
    padding: 10, borderWidth: 1, borderColor: 'rgba(0,0,0,0.06)',
  },
  summaryLabel: { fontSize: FontSize.xs, color: Colors.textTertiary, textTransform: 'uppercase', letterSpacing: 0.5 },
  summaryValue: { fontSize: FontSize.lg, fontWeight: FontWeight.bold, color: Colors.textPrimary, marginTop: 4 },
  // Pencarian + chip filter/urutan — pola History.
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
  chipDivider: { width: 1, height: 24, backgroundColor: 'rgba(0,0,0,0.12)', marginHorizontal: 2 },
  resultCount: { fontSize: FontSize.xs, color: Colors.textTertiary, paddingHorizontal: 12, paddingVertical: 8 },
  // Tabel — disalin dari TransactionHistoryScreen (zebra, sel 12px).
  tableContainer: { flex: 1 },
  listContent: { paddingBottom: 96 }, // 96 = tinggi FAB 56 + bottom 24 + ruang 16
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
  tableFooter: {
    backgroundColor: Colors.surfaceLight,
    borderTopWidth: 1,
    borderColor: Colors.border,
  },
  footerCell: { fontSize: 12, fontWeight: FontWeight.bold, color: Colors.textPrimary },
  colName: { flex: 1.9, minWidth: 0, flexShrink: 1 },
  colTrx: { flex: 0.5, textAlign: 'right', minWidth: 0, flexShrink: 1 },
  colMoney: { flex: 1.5, textAlign: 'right', minWidth: 0, flexShrink: 1 },
  nameCell: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingRight: 4, minWidth: 0 },
  statusDot: { width: 8, height: 8, borderRadius: 4, flexShrink: 0 },
  nameText: { flex: 1, flexShrink: 1, minWidth: 0, fontSize: 12, fontWeight: FontWeight.bold, color: ACCENT },
  // Badge teks "Nonaktif" di samping nama — jangan hanya warna titik.
  inactiveBadge: { backgroundColor: 'rgba(0,0,0,0.06)', paddingHorizontal: 6, paddingVertical: 2, borderRadius: 4, flexShrink: 0 },
  inactiveBadgeText: { fontSize: 9, fontWeight: FontWeight.bold, color: Colors.textTertiary },
  feeText: { color: ACCENT, fontWeight: FontWeight.bold },
  sub: { fontSize: FontSize.sm, color: Colors.textSecondary, marginTop: 2 },
  fab: {
    position: 'absolute', right: 20, bottom: 24, width: 56, height: 56, borderRadius: 28,
    backgroundColor: ACCENT, alignItems: 'center', justifyContent: 'center',
    elevation: 4, shadowColor: '#000', shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.25, shadowRadius: 4,
  },
  feeCard: {
    backgroundColor: Colors.surface,
    borderRadius: BorderRadius.md,
    padding: Spacing.md,
    marginHorizontal: Spacing.lg,
    marginTop: Spacing.md,
    marginBottom: Spacing.sm,
    borderWidth: 1,
    borderColor: 'rgba(0,0,0,0.05)',
  },
  feeCardHeader: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 8 },
  feeCardTitle: { fontSize: FontSize.md, fontWeight: FontWeight.bold, color: Colors.textPrimary, flex: 1 },
  feeStatusText: { fontSize: FontSize.sm, fontWeight: FontWeight.bold, color: ACCENT },
  feeRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 8 },
  feeLabel: { fontSize: FontSize.sm, fontWeight: FontWeight.semibold, color: Colors.textPrimary },
  feePercentInput: { width: 80, textAlign: 'right' },
  feeNote: { fontSize: FontSize.xs, color: Colors.textSecondary, marginTop: 8, lineHeight: 18 },
  totalsRow: { flexDirection: 'row', gap: 8, marginTop: 16 },
  totalBox: { flex: 1, minWidth: 0, backgroundColor: Colors.background, borderRadius: BorderRadius.md, padding: 10, alignItems: 'center', borderWidth: 1, borderColor: 'rgba(0,0,0,0.05)' },
  totalLabel: { fontSize: FontSize.xs, color: Colors.textSecondary },
  totalValue: { fontSize: FontSize.lg, fontWeight: FontWeight.bold, color: Colors.textPrimary, marginTop: 4 },
  totalValueSmall: { fontSize: FontSize.sm, fontWeight: FontWeight.bold, color: Colors.textPrimary, marginTop: 4, textAlign: 'center' },
  detailRowCard: { backgroundColor: Colors.background, borderRadius: BorderRadius.md, padding: 12, marginBottom: 8, borderWidth: 1, borderColor: 'rgba(0,0,0,0.05)' },
  detailRowMain: { gap: 2 },
  detailInvoice: { fontSize: FontSize.sm, fontWeight: FontWeight.bold, color: ACCENT },
  overrideBox: { marginTop: 10, paddingTop: 10, borderTopWidth: 1, borderColor: 'rgba(0,0,0,0.05)' },
  overrideBtns: { flexDirection: 'row', gap: 6 },
  overrideBtn: { flex: 1, paddingVertical: 8, paddingHorizontal: 4, borderRadius: BorderRadius.md, borderWidth: 1, borderColor: 'rgba(0,0,0,0.15)', alignItems: 'center' },
  overrideBtnActive: { backgroundColor: ACCENT, borderColor: ACCENT },
  overrideBtnText: { fontSize: FontSize.xs, fontWeight: FontWeight.semibold, color: Colors.textPrimary, textAlign: 'center' },
  overrideBtnTextActive: { color: '#FFFFFF' },
  overridePercentRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 8 },
  percentSaveBtn: { backgroundColor: ACCENT, borderRadius: BorderRadius.md, paddingHorizontal: 16, paddingVertical: 10, alignItems: 'center', justifyContent: 'center' },
  percentSaveText: { color: '#FFFFFF', fontSize: FontSize.md, fontWeight: FontWeight.bold },
  modalKav: { flex: 1, justifyContent: 'flex-end' },
  modalOverlay: { flex: 1, backgroundColor: Colors.overlay, justifyContent: 'flex-end' },
  modalContent: { backgroundColor: Colors.surface, borderTopLeftRadius: 20, borderTopRightRadius: 20, maxHeight: '80%' },
  modalHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', padding: 16, borderBottomWidth: 1, borderColor: 'rgba(0,0,0,0.05)' },
  modalTitle: { flex: 1, flexShrink: 1, minWidth: 0, fontSize: FontSize.md, fontWeight: FontWeight.bold, color: Colors.textPrimary },
  inputLabel: { fontSize: FontSize.sm, fontWeight: FontWeight.semibold, color: Colors.textPrimary, marginBottom: 6, marginTop: 12 },
  input: {
    borderWidth: 1, borderColor: 'rgba(0,0,0,0.1)', borderRadius: BorderRadius.md,
    paddingHorizontal: 12, paddingVertical: 10, fontSize: FontSize.md, color: Colors.textPrimary,
    backgroundColor: Colors.background,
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
  detailName: { fontSize: FontSize.xl, fontWeight: FontWeight.extrabold, color: ACCENT },
  detailRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 4,
  },
  detailLabel: { fontSize: FontSize.sm, color: Colors.textTertiary, flexShrink: 0, marginRight: 12 },
  detailValue: { flex: 1, flexShrink: 1, minWidth: 0, fontSize: FontSize.sm, fontWeight: FontWeight.semibold, color: Colors.textPrimary, textAlign: 'right' },
  statusBadge: {
    paddingHorizontal: 10, paddingVertical: 4,
    borderRadius: BorderRadius.full,
  },
  statusText: { fontSize: FontSize.xs, fontWeight: FontWeight.bold },
  toggleBtn: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6,
    backgroundColor: ACCENT + '12', paddingVertical: 10, borderRadius: BorderRadius.md, marginTop: 8,
  },
  toggleBtnText: { color: ACCENT, fontWeight: FontWeight.bold, fontSize: FontSize.sm },
  itemsLabel: {
    fontSize: FontSize.sm,
    fontWeight: FontWeight.bold,
    color: Colors.textSecondary,
    marginTop: Spacing.sm,
  },
});

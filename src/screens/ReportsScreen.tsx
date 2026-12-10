import React, { useState, useEffect } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  ScrollView,
  ActivityIndicator,
  RefreshControl,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as Print from 'expo-print';
import * as Sharing from 'expo-sharing';
import { useNavigation } from '@react-navigation/native';
import { reportService } from '../services/report.service';
import { salesService } from '../services/sales.service';
import { Colors, BorderRadius, Spacing, FontSize, FontWeight } from '../constants/theme';
import { GlassCard, StatusBadge, StatCard } from '../components/ui';
import type { Sale, FinancialReport } from '../types';
import { acquirePrintLock, releasePrintLock } from '../utils/printLock';
import { toLocalDateString } from '../utils/dates';
import { formatDate, formatDateTime, getPaymentMethodLabel } from '../utils/formatters';
import { AppToast } from '../utils/toast';

// Ronde 3 (D-52): escape teks ke HTML laporan — nama pelanggan / nomor
// invoice bisa berisi `<`, `&`, dsb. yang merusak layout PDF.
const escapeHtml = (value: string | number | null | undefined): string =>
  String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

export const ReportsScreen: React.FC = () => {
  const navigation = useNavigation<any>();
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [period, setPeriod] = useState<'daily' | 'weekly' | 'monthly' | 'yearly'>('daily');
  const [financials, setFinancials] = useState<FinancialReport | null>(null);
  const [recentSales, setRecentSales] = useState<Sale[]>([]);
  const [isPrinting, setIsPrinting] = useState(false);
  const [isSharing, setIsSharing] = useState(false);
  // UI fix 9 Des 2026 (kat. D, pola Riwayat): gagal muat jangan tampil
  // angka Rp 0 / daftar kosong palsu — tampilkan pesan gagal + "Coba Lagi".
  const [loadError, setLoadError] = useState(false);
  // UI fix 9 Des 2026: ganti periode tidak lagi menampilkan spinner
  // fullscreen (daftar lama dipertahankan + indikator kecil di judul daftar).
  const [periodLoading, setPeriodLoading] = useState(false);

  // WS-3 (paket ke-5): daftar transaksi HARUS mengikuti periode yang dipilih.
  // Dulu getSales dipanggil TANPA dateFrom/dateTo untuk Harian/Mingguan/
  // Bulanan (hanya Tahunan yang punya range), jadi daftar 'Riwayat Transaksi
  // Terbaru' — dan tabel yang sama di PDF laporan — menampilkan 10 transaksi
  // terakhir dari tanggal berapa pun, padahal kop PDF-nya 'Periode: Hari Ini'.
  // Range dihitung dari kalender lokal; minggu = Senin–Minggu (konvensi
  // Indonesia). Kalau definisi minggu backend ternyata berbeda (mis.
  // Minggu–Sabtu), yang meleset hanya batas tepi minggu.
  const getSalesRangeForPeriod = (activePeriod: 'daily' | 'weekly' | 'monthly' | 'yearly') => {
    const now = new Date();
    if (activePeriod === 'daily') {
      const today = toLocalDateString(now);
      return { dateFrom: today, dateTo: today };
    }
    if (activePeriod === 'weekly') {
      const monday = new Date(now);
      monday.setDate(now.getDate() - ((now.getDay() + 6) % 7));
      const sunday = new Date(monday);
      sunday.setDate(monday.getDate() + 6);
      return { dateFrom: toLocalDateString(monday), dateTo: toLocalDateString(sunday) };
    }
    if (activePeriod === 'monthly') {
      const first = new Date(now.getFullYear(), now.getMonth(), 1);
      const last = new Date(now.getFullYear(), now.getMonth() + 1, 0);
      return { dateFrom: toLocalDateString(first), dateTo: toLocalDateString(last) };
    }
    return {};
  };

  const fetchData = async (activePeriod = period) => {
    setLoadError(false);
    try {
      let params: any = { period: activePeriod };

      // If yearly, send dateFrom and dateTo for the current year
      // This is efficient and automatic for the next year
      if (activePeriod === 'yearly') {
        // Ronde 3 (D-49): batas tahun HARUS tanggal lokal (YYYY-MM-DD),
        // bukan toISOString() (UTC). 1 Jan 00:00 WITA = 31 Des 16:00 UTC
        // — dengan ISO, transaksi 1 Jan 00:00–07:59 WITA hilang dari
        // laporan tahunan. Sama seperti periode lain di atas.
        const currentYear = new Date().getFullYear();
        params = {
          dateFrom: toLocalDateString(new Date(currentYear, 0, 1)),
          dateTo: toLocalDateString(new Date(currentYear, 11, 31)),
        };
      }

      // Tahunan sudah punya range tahun penuh di params; periode lain pakai
      // range kalender di atas supaya daftar transaksi = transaksi periode itu.
      const salesRange = activePeriod === 'yearly'
        ? { dateFrom: params.dateFrom, dateTo: params.dateTo }
        : getSalesRangeForPeriod(activePeriod);

      const [finRes, salesRes] = await Promise.all([
        reportService.getFinancialReport(params),
        salesService.getSales({ limit: activePeriod === 'yearly' ? 50 : 10, ...salesRange }),
      ]);

      if (finRes.success && finRes.data) {
        setFinancials(finRes.data);
      }
      if (salesRes.success && salesRes.data?.sales) {
        setRecentSales(salesRes.data.sales);
      }
      // Salah satu sumber gagal = data di layar tidak bisa dipercaya penuh.
      if (!finRes.success || !salesRes.success) {
        setLoadError(true);
      }
    } catch (e) {
      console.warn('[REPORTS] Error loading reports:', e);
      setLoadError(true);
    } finally {
      setLoading(false);
      setRefreshing(false);
      setPeriodLoading(false);
    }
  };

  useEffect(() => {
    fetchData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handlePeriodChange = (newPeriod: 'daily' | 'weekly' | 'monthly' | 'yearly') => {
    if (newPeriod === period || periodLoading) return;
    setPeriod(newPeriod);
    // UI fix 9 Des 2026: JANGAN setLoading(true) — dulu ganti periode
    // menampilkan spinner fullscreen dan daftar lama hilang. Sekarang daftar
    // lama dipertahankan + indikator kecil sampai data baru datang.
    setPeriodLoading(true);
    fetchData(newPeriod);
  };

  const onRefresh = () => {
    setRefreshing(true);
    fetchData();
  };

  const getPeriodLabel = () => {
    if (period === 'daily') return 'Hari Ini';
    if (period === 'weekly') return 'Minggu Ini';
    if (period === 'monthly') return 'Bulan Ini';
    return `Tahun ${new Date().getFullYear()}`;
  };

  const generateReportHtml = () => {
    if (!financials) return '';
    const printDateStr = new Date().toLocaleString('id-ID', { timeZone: 'Asia/Makassar', dateStyle: 'long', timeStyle: 'short' }) + ' WITA';
    const signDateStr = new Date().toLocaleDateString('id-ID', { timeZone: 'Asia/Makassar', dateStyle: 'long' });
    const revenueStr = (financials.totalRevenue || 0).toLocaleString('id-ID');
    const profitStr = (financials.totalProfit || 0).toLocaleString('id-ID');
    const transactionCountStr = String(financials.totalTransactions || 0);

    let rowsHtml = '';
    recentSales.forEach((sale) => {
      // UI fix 9 Des 2026: tanggal PDF pakai helper (zona WITA + guard
      // tanggal invalid -> '-'), metode bayar pakai label Indonesia.
      const dateStr = formatDateTime(sale.createdAt);
      rowsHtml += `
        <tr>
          <td>${escapeHtml(sale.invoiceNumber)}</td>
          <td>${escapeHtml(dateStr)}</td>
          <td>${escapeHtml(sale.customer?.name || 'Customer Umum')}</td>
          <td>${escapeHtml(getPaymentMethodLabel(sale.paymentMethod))}</td>
          <td class="text-right">Rp ${sale.grandTotal.toLocaleString('id-ID')}</td>
        </tr>
      `;
    });

    if (recentSales.length === 0) {
      rowsHtml = '<tr><td colspan="5" style="text-align: center; color: #888;">Tidak ada transaksi pada periode ini</td></tr>';
    }

    return `
      <!DOCTYPE html>
      <html>
      <head>
        <meta charset="utf-8">
        <title>Laporan Keuangan TB Masdar Utama</title>
        <style>
          body { font-family: system-ui, -apple-system, sans-serif; color: #111; padding: 40px; margin: 0; line-height: 1.4; }
          .header { text-align: center; margin-bottom: 30px; border-bottom: 3px double #111; padding-bottom: 15px; }
          .header h1 { margin: 0 0 5px 0; font-size: 24px; font-weight: 800; letter-spacing: 0.5px; }
          .header p { margin: 3px 0; font-size: 13px; color: #444; }
          .section-title { font-size: 14px; font-weight: bold; border-bottom: 2px solid #111; padding-bottom: 6px; margin-top: 35px; margin-bottom: 15px; text-transform: uppercase; letter-spacing: 0.5px; }
          table { width: 100%; border-collapse: collapse; margin-bottom: 30px; }
          th, td { border: 1px solid #111; padding: 10px 12px; text-align: left; font-size: 11px; }
          th { background-color: #f0f0f0; font-weight: 700; text-transform: uppercase; font-size: 10px; }
          .text-right { text-align: right; }
          .summary-box { display: flex; justify-content: space-between; margin-bottom: 20px; gap: 15px; }
          .summary-item { flex: 1; border: 1px solid #111; padding: 15px; text-align: center; }
          .summary-item h3 { margin: 0 0 6px 0; font-size: 10px; color: #444; text-transform: uppercase; letter-spacing: 0.5px; }
          .summary-item p { margin: 0; font-size: 18px; font-weight: 800; }
          .footer { margin-top: 60px; display: flex; justify-content: flex-end; }
          .signature { text-align: center; width: 200px; font-size: 12px; }
          .signature-space { height: 60px; }
        </style>
      </head>
      <body>
        <div class="header">
          <h1>TB MASDAR UTAMA</h1>
          <p>Laporan Ringkasan Keuangan - Periode: ${getPeriodLabel()}</p>
          <p>Dicetak pada: ${printDateStr}</p>
        </div>

        <div class="summary-box">
          <div class="summary-item">
            <h3>Omzet Penjualan</h3>
            <p>Rp ${revenueStr}</p>
          </div>
          <div class="summary-item">
            <h3>Laba Bersih</h3>
            <p>Rp ${profitStr}</p>
          </div>
          <div class="summary-item">
            <h3>Jumlah Transaksi</h3>
            <p>${transactionCountStr}</p>
          </div>
        </div>

        <div class="section-title">Riwayat Transaksi Terbaru</div>
        <table>
          <thead>
            <tr>
              <th style="width: 25%;">No. Invoice</th>
              <th style="width: 25%;">Tanggal</th>
              <th style="width: 25%;">Pelanggan</th>
              <th style="width: 13%;">Metode</th>
              <th style="width: 12%; text-align: right;">Total</th>
            </tr>
          </thead>
          <tbody>
            ${rowsHtml}
          </tbody>
        </table>

        <div class="footer">
          <div class="signature">
            <p>Makassar, ${signDateStr}</p>
            <div class="signature-space"></div>
            <p><b>Administrasi</b></p>
          </div>
        </div>
      </body>
      </html>
    `;
  };

  const handlePrintReport = async () => {
    if (!financials || isPrinting) return;
    if (!acquirePrintLock()) return;
    setIsPrinting(true);
    try {
      const html = generateReportHtml();
      await Print.printAsync({ html });
    } catch (error) {
      console.warn('[PRINT_REPORT_ERROR]', error);
      AppToast.error('Gagal', 'Gagal mencetak laporan. Periksa printer / koneksi, lalu coba lagi.');
    } finally {
      setIsPrinting(false);
      releasePrintLock();
    }
  };

  const handleShareReport = async () => {
    if (!financials || isSharing) return;
    if (!acquirePrintLock()) return;
    setIsSharing(true);
    try {
      const html = generateReportHtml();
      const { uri } = await Print.printToFileAsync({ html });
      await Sharing.shareAsync(uri, {
        mimeType: 'application/pdf',
        dialogTitle: `Share Laporan Keuangan ${getPeriodLabel()}`,
        UTI: 'com.adobe.pdf',
      });
    } catch (error) {
      console.warn('[SHARE_REPORT_ERROR]', error);
      AppToast.error('Gagal', 'Gagal membagikan laporan PDF. Coba lagi.');
    } finally {
      setIsSharing(false);
      releasePrintLock();
    }
  };

  if (loading && !refreshing) {
    return (
      <View style={styles.loadingBox}>
        <ActivityIndicator size="large" color={Colors.primary} />
      </View>
    );
  }

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={styles.contentContainer}
      refreshControl={
        <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={Colors.primary} />
      }
    >
      {/* Period Selector Tabs */}
      <View style={styles.periodTabs}>
        {(['daily', 'weekly', 'monthly', 'yearly'] as const).map((p) => (
          <TouchableOpacity
            key={p}
            style={[styles.tab, period === p && styles.tabActive]}
            onPress={() => handlePeriodChange(p)}
            disabled={periodLoading}
            accessibilityRole="button"
            accessibilityLabel={`Periode ${p === 'daily' ? 'Harian' : p === 'weekly' ? 'Mingguan' : p === 'monthly' ? 'Bulanan' : 'Tahunan'}`}
            accessibilityState={{ selected: period === p, disabled: periodLoading }}
          >
            <Text style={[styles.tabText, period === p && styles.tabTextActive]} numberOfLines={1}>
              {p === 'daily' ? 'Harian' : p === 'weekly' ? 'Mingguan' : p === 'monthly' ? 'Bulanan' : 'Tahunan'}
            </Text>
          </TouchableOpacity>
        ))}
      </View>

      {/* Action Buttons Row */}
      <View style={styles.reportActionsRow}>
        <TouchableOpacity
          style={[styles.reportActionBtn, isPrinting && { opacity: 0.6 }]}
          onPress={handlePrintReport}
          disabled={isPrinting}
          activeOpacity={0.7}
          hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
          accessibilityRole="button"
          accessibilityLabel="Cetak laporan"
        >
          {isPrinting ? (
            <ActivityIndicator size="small" color="#333333" />
          ) : (
            <>
              <Ionicons name="print-outline" size={18} color="#333333" />
              <Text style={styles.reportActionText}>Cetak B&W</Text>
            </>
          )}
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.reportActionBtn, isSharing && { opacity: 0.6 }]}
          onPress={handleShareReport}
          disabled={isSharing}
          activeOpacity={0.7}
          hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
          accessibilityRole="button"
          accessibilityLabel="Bagikan laporan sebagai PDF"
        >
          {isSharing ? (
            <ActivityIndicator size="small" color="#333333" />
          ) : (
            <>
              <Ionicons name="share-social-outline" size={18} color="#333333" />
              <Text style={styles.reportActionText}>Bagikan PDF</Text>
            </>
          )}
        </TouchableOpacity>
      </View>

      {/* Ronde 3 (F-08/D-50): muat ulang gagal SEMENTARA data lama masih
          tampil — beri tahu supaya angka lama tidak dibaca sebagai angka
          periode baru. */}
      {loadError && (financials || recentSales.length > 0) ? (
        <View style={[styles.errorBox, { paddingVertical: 12, marginBottom: Spacing.md }]}>
          <Text style={styles.errorDesc}>
            Data di bawah mungkin tidak terbaru — gagal memuat ulang. Tarik ke bawah untuk mencoba lagi.
          </Text>
        </View>
      ) : null}

      {/* UI fix 9 Des 2026: kalau laporan gagal dimuat dan belum ada data
          sama sekali, tampilkan pesan gagal + "Coba Lagi" — bukan angka
          Rp 0 palsu. Kalau data lama masih ada, daftar lama tetap tampil. */}
      {loadError && !financials && recentSales.length === 0 ? (
        <View style={styles.errorBox}>
          <Ionicons name="cloud-offline-outline" size={48} color={Colors.textTertiary} />
          <Text style={styles.errorTitle}>Gagal memuat laporan</Text>
          <Text style={styles.errorDesc}>Periksa koneksi internet, lalu coba lagi.</Text>
          <TouchableOpacity
            style={styles.retryBtn}
            onPress={() => fetchData()}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            accessibilityRole="button"
            accessibilityLabel="Coba lagi memuat laporan"
          >
            <Text style={styles.retryBtnText}>Coba Lagi</Text>
          </TouchableOpacity>
        </View>
      ) : (
        <>
          {/* Financials overview cards */}
          <Text style={styles.sectionTitle}>Ringkasan Performa ({getPeriodLabel()})</Text>
          <View style={styles.metricsContainer}>
            <View style={styles.row}>
              <StatCard
                title="Omzet Penjualan"
                value={financials ? `Rp ${(financials.totalRevenue || 0).toLocaleString('id-ID')}` : '—'}
                icon="trending-up-outline"
                iconColor={Colors.success}
              />
              <StatCard
                title="Laba Bersih"
                value={financials ? `Rp ${(financials.totalProfit || 0).toLocaleString('id-ID')}` : '—'}
                icon="cash-outline"
                iconColor={Colors.primaryStart}
              />
            </View>
            <View style={[styles.row, { marginTop: Spacing.md }]}>
              <StatCard
                title="Jumlah Transaksi"
                value={financials ? financials.totalTransactions || 0 : '—'}
                icon="cart-outline"
                iconColor={Colors.info}
              />
              <StatCard
                title="Utang Pelanggan"
                value={financials ? `Rp ${(financials.totalCustomerDebt || 0).toLocaleString('id-ID')}` : '—'}
                icon="calendar-outline"
                iconColor={Colors.warning}
              />
            </View>
          </View>
        </>
      )}

      {/* Recent sales history list */}
      <View style={styles.listHeaderRow}>
        <Text style={[styles.sectionTitle, { marginTop: 0, marginBottom: 0, flexShrink: 1 }]} numberOfLines={1}>
          Riwayat Transaksi Terbaru
        </Text>
        {periodLoading && <ActivityIndicator size="small" color={Colors.primary} />}
      </View>

      {loadError && recentSales.length === 0 ? (
        <GlassCard blur={false} padding={24} style={styles.emptyCard}>
          <Ionicons name="cloud-offline-outline" size={48} color={Colors.textTertiary} />
          <Text style={styles.emptyText}>Gagal memuat riwayat transaksi.</Text>
          <Text style={styles.emptyDesc}>Periksa koneksi internet, lalu coba lagi.</Text>
          <TouchableOpacity
            style={styles.retryBtn}
            onPress={() => fetchData()}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            accessibilityRole="button"
            accessibilityLabel="Coba lagi memuat riwayat transaksi"
          >
            <Text style={styles.retryBtnText}>Coba Lagi</Text>
          </TouchableOpacity>
        </GlassCard>
      ) : recentSales.length === 0 ? (
        <GlassCard blur={false} padding={24} style={styles.emptyCard}>
          <Ionicons name="receipt-outline" size={48} color={Colors.textTertiary} />
          <Text style={styles.emptyText}>Belum ada riwayat transaksi penjualan.</Text>
          <Text style={styles.emptyDesc}>Coba ganti periode atau periksa lagi nanti.</Text>
        </GlassCard>
      ) : (
        <View style={styles.salesList}>
          {recentSales.map((sale) => (
            <TouchableOpacity
              key={sale.id}
              activeOpacity={0.85}
              onPress={() => navigation.navigate('History', { saleId: sale.id })}
              accessibilityRole="button"
              accessibilityLabel={`Lihat detail transaksi ${sale.invoiceNumber}`}
            >
              {/* UI fix 9 Des 2026: blur={false} — blur dihitung ulang tiap
                  frame saat scroll dan bikin jank di daftar ini. */}
              <GlassCard blur={false} padding={16} style={styles.saleCard}>
                <View style={styles.saleHeader}>
                  <View style={{ flex: 1, flexShrink: 1 }}>
                    <Text style={styles.saleInvoice} numberOfLines={1}>{sale.invoiceNumber}</Text>
                    <Text style={styles.saleCustomer} numberOfLines={1}>{sale.customer?.name || 'Customer Umum'}</Text>
                  </View>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 2 }}>
                    <StatusBadge status={sale.status} />
                    <Ionicons name="chevron-forward" size={18} color={Colors.textTertiary} />
                  </View>
                </View>

                <View style={styles.saleBody}>
                  <View style={styles.saleInfoGroup}>
                    <Text style={styles.infoLabel}>Tanggal</Text>
                    <Text style={styles.infoText} numberOfLines={1}>
                      {formatDate(sale.createdAt)}
                    </Text>
                  </View>

                  <View style={styles.saleInfoGroup}>
                    <Text style={styles.infoLabel}>Metode Bayar</Text>
                    <View style={styles.paymentBadge}>
                      <Text style={styles.paymentBadgeText} numberOfLines={1}>{getPaymentMethodLabel(sale.paymentMethod)}</Text>
                    </View>
                  </View>

                  <View style={[styles.saleInfoGroup, { alignItems: 'flex-end' }]}>
                    <Text style={styles.infoLabel}>Total Belanja</Text>
                    <Text style={styles.saleTotal} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8}>
                      Rp {sale.grandTotal.toLocaleString('id-ID')}
                    </Text>
                  </View>
                </View>
              </GlassCard>
            </TouchableOpacity>
          ))}
        </View>
      )}
    </ScrollView>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: 'transparent',  // WS-6: tembus ke AppBackground app-wide
  },
  contentContainer: {
    padding: Spacing.lg,
    paddingBottom: Spacing['3xl'],
  },
  loadingBox: {
    flex: 1,
    backgroundColor: 'transparent',  // WS-6: tembus ke AppBackground app-wide
    alignItems: 'center',
    justifyContent: 'center',
  },
  periodTabs: {
    flexDirection: 'row',
    backgroundColor: Colors.backgroundSecondary,
    borderRadius: BorderRadius.md,
    padding: 4,
    borderWidth: 1,
    borderColor: Colors.border,
    gap: 4,
    marginBottom: Spacing.lg,
  },
  tab: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    height: 38,
    borderRadius: BorderRadius.sm,
  },
  tabActive: {
    backgroundColor: Colors.primary,
  },
  tabText: {
    fontSize: FontSize.xs,
    fontWeight: FontWeight.medium,
    color: Colors.textTertiary,
  },
  tabTextActive: {
    color: '#FFFFFF',
    fontWeight: FontWeight.bold,
  },
  sectionTitle: {
    fontSize: FontSize.md,
    fontWeight: FontWeight.bold,
    color: Colors.textPrimary,
    marginTop: Spacing.md,
    marginBottom: Spacing.md,
    letterSpacing: 0.2,
  },
  metricsContainer: {},
  row: {
    flexDirection: 'row',
    gap: Spacing.md,
  },
  emptyCard: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.sm,
    marginTop: Spacing.sm,
  },
  emptyText: {
    fontSize: FontSize.sm,
    color: Colors.textSecondary,
    fontWeight: FontWeight.medium,
    textAlign: 'center',
  },
  emptyDesc: {
    fontSize: FontSize.sm,
    color: Colors.textTertiary,
    textAlign: 'center',
  },
  listHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    marginTop: Spacing.md,
    marginBottom: Spacing.md,
  },
  errorBox: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.sm,
    paddingVertical: Spacing['2xl'],
  },
  errorTitle: {
    fontSize: FontSize.md,
    fontWeight: FontWeight.bold,
    color: Colors.textPrimary,
    textAlign: 'center',
  },
  errorDesc: {
    fontSize: FontSize.sm,
    color: Colors.textSecondary,
    textAlign: 'center',
  },
  retryBtn: {
    backgroundColor: Colors.primary,
    paddingHorizontal: Spacing.lg,
    paddingVertical: Spacing.sm,
    borderRadius: BorderRadius.md,
    marginTop: Spacing.sm,
  },
  retryBtnText: {
    fontSize: FontSize.sm,
    fontWeight: FontWeight.bold,
    color: '#FFFFFF',
  },
  salesList: {
    gap: Spacing.md,
    marginTop: Spacing.sm,
  },
  saleCard: {
    backgroundColor: Colors.backgroundSecondary,
  },
  saleHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    borderBottomWidth: 1,
    borderColor: Colors.border,
    paddingBottom: Spacing.md,
  },
  saleInvoice: {
    fontSize: FontSize.sm,
    fontWeight: FontWeight.bold,
    color: Colors.textPrimary,
  },
  saleCustomer: {
    fontSize: 11,
    color: Colors.textTertiary,
    marginTop: 2,
  },
  saleBody: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: Spacing.md,
  },
  saleInfoGroup: {
    flex: 1,
  },
  infoLabel: {
    fontSize: 9,
    color: Colors.textTertiary,
    textTransform: 'uppercase',
  },
  infoText: {
    fontSize: FontSize.xs,
    color: Colors.textSecondary,
    fontWeight: FontWeight.medium,
    marginTop: 2,
  },
  paymentBadge: {
    backgroundColor: Colors.infoLight,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: BorderRadius.sm,
    alignSelf: 'flex-start',
    marginTop: 2,
    borderWidth: 1,
    borderColor: Colors.border,
  },
  paymentBadgeText: {
    fontSize: 9,
    fontWeight: FontWeight.bold,
    color: Colors.info,
  },
  saleTotal: {
    fontSize: FontSize.md,
    fontWeight: FontWeight.bold,
    color: Colors.success,
    marginTop: 2,
  },
  reportActionsRow: {
    flexDirection: 'row',
    gap: Spacing.md,
    marginBottom: Spacing.md,
  },
  reportActionBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#FFFFFF',
    borderWidth: 1.5,
    borderColor: '#333333',
    borderRadius: BorderRadius.md,
    height: 44,
    gap: Spacing.xs,
  },
  reportActionText: {
    fontSize: FontSize.sm,
    fontWeight: FontWeight.bold,
    color: '#333333',
  },
});

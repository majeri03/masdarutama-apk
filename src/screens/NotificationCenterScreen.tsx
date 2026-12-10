import React, { useEffect, useState, useCallback } from 'react';
import { View, Text, StyleSheet, FlatList, TouchableOpacity, ScrollView, Alert, RefreshControl } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useNavigation, useFocusEffect } from '@react-navigation/native';
import { useNotificationCenterStore } from '../stores/notificationCenter.store';
import { humanizeNotificationBody, normalizeNotificationData } from '../utils/notificationText';
import { formatDateTime } from '../utils/formatters';
import { Colors, Spacing, FontSize, FontWeight, BorderRadius } from '../constants/theme';
import { GlassCard } from '../components/ui';
import { navigateToScreen, sendTestNotification, getPushTokenStatus } from '../hooks/usePushNotifications';

/**
 * Kategori filter notifikasi
 */
const CATEGORIES = [
  { key: '', label: 'Semua', icon: 'notifications-outline' as const, color: Colors.primaryStart },
  { key: 'unread', label: 'Belum dibaca', icon: 'mail-unread-outline' as const, color: Colors.primaryStart },
  { key: 'finance', label: 'Keuangan', icon: 'cash-outline' as const, color: Colors.error },
  { key: 'orders', label: 'Pesanan', icon: 'receipt-outline' as const, color: Colors.warning },
  { key: 'deliveries', label: 'Pengiriman', icon: 'car-outline' as const, color: Colors.info },
  { key: 'stock', label: 'Stok', icon: 'cube-outline' as const, color: Colors.success },
  { key: 'purchase', label: 'Pembelian', icon: 'cart-outline' as const, color: Colors.primaryStart },
];

// Mendapatkan ikon dan warna berdasarkan konten notifikasi
const getNotifMeta = (item: any): { icon: any; color: string; category: string } => {
  const titleLower = (item.title || item.request?.content?.title || '').toLowerCase();
  const bodyLower = (item.body || item.request?.content?.body || item.subtitle || '').toLowerCase();
  const notifData = item.data || item.request?.content?.data || {};
  const type = String(notifData?.type || item.type || '').toLowerCase();
  const screen = String(notifData?.screen || '').toLowerCase();

  // 1. Deteksi Pengiriman / Deliveries
  if (
    type.includes('deliver') ||
    screen.includes('deliver') ||
    titleLower.includes('surat jalan') ||
    titleLower.includes('pengiriman') ||
    bodyLower.includes('transit') ||
    bodyLower.includes('sopir') ||
    titleLower.includes('diantar')
  ) {
    return { icon: 'car-outline', color: Colors.info, category: 'deliveries' };
  }

  // 2. Deteksi Keuangan / Finance / Debt
  if (
    type.includes('finance') ||
    type.includes('debt') ||
    type.includes('payment') ||
    screen.includes('debt') ||
    titleLower.includes('hutang') ||
    titleLower.includes('piutang') ||
    titleLower.includes('cicilan') ||
    titleLower.includes('pembayaran')
  ) {
    return { icon: 'cash-outline', color: Colors.error, category: 'finance' };
  }

  // 3. Deteksi Pembelian / Purchase / PO
  if (
    type.includes('purchase') ||
    screen.includes('purchase') ||
    titleLower.includes('purchase order') ||
    titleLower.includes('pembelian') ||
    titleLower.includes('po #')
  ) {
    return { icon: 'cart-outline', color: Colors.primaryStart, category: 'purchase' };
  }

  // 4. Deteksi Pesanan / Penjualan / Orders
  if (
    type.includes('order') ||
    type.includes('sale') ||
    screen.includes('pos') ||
    screen.includes('history') ||
    titleLower.includes('pesanan') ||
    titleLower.includes('penjualan') ||
    titleLower.includes('kasir') ||
    bodyLower.includes('inv ')
  ) {
    return { icon: 'receipt-outline', color: Colors.warning, category: 'orders' };
  }

  // 5. Deteksi Stok / Stock Opname
  if (
    type.includes('stock') ||
    screen.includes('stock') ||
    titleLower.includes('stok') ||
    bodyLower.includes('stok')
  ) {
    return { icon: 'cube-outline', color: Colors.success, category: 'stock' };
  }

  return { icon: 'notifications-outline', color: Colors.primaryStart, category: '' };
};

export const NotificationCenterScreen: React.FC = () => {
  const navigation = useNavigation<any>();
  const [activeFilter, setActiveFilter] = useState('');
  const {
    notifications,
    markAsRead,
    markAllAsRead,
    deleteNotification,
    clearReadNotifications,
    cleanupOldNotifications,
    fetchRemoteNotifications,
  } = useNotificationCenterStore();

  const [testingNotif, setTestingNotif] = useState(false);
  // UI-129 (kat. D): gagal ambil notifikasi remote dulu diam — daftar
  // lokal tampil seperti "tidak ada notifikasi". Sekarang ada banner error.
  const [remoteError, setRemoteError] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  useEffect(() => {
    cleanupOldNotifications();
    // UI-129: fetchRemoteNotifications mengembalikan false kalau gagal
    // (store) — tampilkan banner, bukan daftar kosong.
    // Ronde 3 (D-08): dulu .catch() di sini MATI — fungsi store tidak
    // pernah melempar, jadi banner error tidak pernah tampil.
    fetchRemoteNotifications().then((ok) => {
      if (!ok) setRemoteError(true);
    });
  }, []);

  // Ronde 3 (S-N14): ambil ulang tiap kali layar dibuka kembali — dulu
  // hanya saat mount, jadi notifikasi yang masuk saat layar lain aktif
  // tidak tampil sampai app di-restart.
  useFocusEffect(
    useCallback(() => {
      fetchRemoteNotifications().then((ok) => {
        if (!ok) setRemoteError(true);
      });
    }, []),
  );

  const onRefresh = () => {
    setRefreshing(true);
    setRemoteError(false);
    fetchRemoteNotifications()
      .then((ok) => {
        if (!ok) setRemoteError(true);
      })
      .finally(() => setRefreshing(false));
  };

  // FIX (Nov 2026): tombol tes — memisahkan masalah "izin/channel HP" dari
  // masalah "server tidak mengirim push". Kalau tes ini muncul tapi pesanan
  // tidak muncul, berarti server/token yang bermasalah, bukan HP.
  const handleTestNotification = async () => {
    if (testingNotif) return;
    setTestingNotif(true);
    try {
      const res = await sendTestNotification();
      const status = await getPushTokenStatus();
      Alert.alert(
        res.ok ? 'Tes Terkirim' : 'Tes Gagal',
        res.ok
          ? `Banner tes sudah dijadwalkan.\n\nIzin: ${status.permission}\nToken: ${status.tokenPreview}\nTerdaftar di server: ${status.synced ? 'Ya' : 'Belum — token mungkin belum tersimpan di server, coba tutup-buka aplikasi lalu tes lagi.'}\n\nKalau banner tidak muncul juga, cek channel notifikasi & mode Jangan Ganggu di HP.`
          : (res.reason ?? 'Izin notifikasi ditolak.'),
      );
    } catch (e) {
      Alert.alert('Tes Gagal', 'Tidak bisa menjadwalkan notifikasi tes. Coba lagi.');
    } finally {
      setTestingNotif(false);
    }
  };

  // WS-2 (25 Nov 2026): hapus SATU notifikasi. Dulu tidak ada tombol hapus
  // per item — pengguna hanya bisa "Bersihkan Terbaca". Kalau hapus server
  // gagal, store mengembalikan item ke daftar dan di sini tampil pesan error
  // (tidak lagi gagal diam-diam lalu "muncul lagi" tanpa penjelasan).
  const handleDeleteOne = (id: string, title: string) => {
    Alert.alert('Hapus Notifikasi', `Hapus notifikasi "${title}"?`, [
      { text: 'Batal', style: 'cancel' },
      {
        text: 'Hapus',
        style: 'destructive',
        onPress: async () => {
          const ok = await deleteNotification(id);
          if (!ok) {
            Alert.alert(
              'Gagal Menghapus',
              'Notifikasi tidak berhasil dihapus dari server (mis. tidak ada internet). Coba lagi — notifikasi dikembalikan ke daftar supaya tidak hilang diam-diam.',
            );
          }
        },
      },
    ]);
  };

  // Ronde 3 (D-17): "Bersihkan Terbaca" menghapus permanen di server —
  // tanya dulu; sebelumnya satu ketukan langsung menghapus semua.
  const handleClearRead = async () => {
    const readCount = notifications.filter((n) => n.isRead).length;
    if (readCount === 0) return;
    Alert.alert(
      'Bersihkan Terbaca?',
      `${readCount} notifikasi yang sudah dibaca akan dihapus permanen.`,
      [
        { text: 'Batal', style: 'cancel' },
        {
          text: 'Hapus',
          style: 'destructive',
          onPress: async () => {
            try {
              await clearReadNotifications();
            } catch {
              Alert.alert(
                'Gagal Membersihkan',
                'Notifikasi terbaca tidak berhasil dihapus dari server (mis. tidak ada internet). Daftar dikembalikan seperti semula — coba lagi nanti.',
              );
            }
          },
        },
      ],
    );
  };

  // Ronde 3 (S-N16): "Baca Semua" tanpa konfirmasi berisiko menandai
  // notifikasi penting sebagai dibaca tanpa sengaja — tanya dulu.
  const handleMarkAllAsRead = () => {
    const unreadCount = notifications.filter((n) => !n.isRead).length;
    if (unreadCount === 0) return;
    Alert.alert(
      'Tandai Semua Dibaca?',
      `${unreadCount} notifikasi belum dibaca akan ditandai sudah dibaca.`,
      [
        { text: 'Batal', style: 'cancel' },
        { text: 'Ya, Tandai', onPress: () => markAllAsRead() },
      ],
    );
  };

  // UI-130 (kat. E/D): tanggal memakai formatDateTime (guard tanggal
  // rusak -> '-', zona WITA) — dulu `new Date(...).toLocaleString` tanpa
  // guard bisa tampil "Invalid Date".
  const formatDate = (isoString: string) => formatDateTime(isoString);

  /** Navigate ke screen yang tepat — bedakan Tab vs Stack */
  const handleNavigate = (screen: string, params?: any) => {
    try {
      navigation.goBack(); // Tutup dulu notification center
      setTimeout(() => {
        navigateToScreen(screen, params);
      }, 100);
    } catch (e) {
      console.warn('[NotifCenter] Navigasi gagal ke screen:', screen);
    }
  };

  // Filter notifikasi berdasarkan kategori aktif
  const filteredNotifications = activeFilter === 'unread'
    ? notifications.filter((n) => !n.isRead)
    : activeFilter
    ? notifications.filter((n) => getNotifMeta(n).category === activeFilter)
    : notifications;

  const unreadCount = notifications.filter((n) => !n.isRead).length;

  const renderItem = ({ item }: { item: any }) => {
    // Fallback jika data dari push notification Expo (struktur berbeda)
    const title = item.title || item.request?.content?.title || 'Notifikasi Baru';
    // WS-2: pertahanan terakhir di render — body JSON mentah (dari build
    // lama / baris server lama) diubah jadi pesan manusiawi di sini juga,
    // supaya tidak ada jalur apa pun yang bisa menampilkan JSON mentah.
    const rawBody = item.body || item.request?.content?.body || item.subtitle || '';
    const notifData = normalizeNotificationData(item.data || item.request?.content?.data || {});
    const body = humanizeNotificationBody(rawBody, notifData);
    const meta = getNotifMeta({ ...item, title, body, data: notifData });

    // Tentukan screen target: dari field 'screen', atau fallback ke mapping kategori
    let targetScreen = notifData?.screen;
    if (!targetScreen) {
      if (meta.category === 'deliveries') targetScreen = 'Delivery';
      else if (meta.category === 'finance') targetScreen = 'Debt';
      else if (meta.category === 'orders') targetScreen = 'History';
      else if (meta.category === 'purchase') targetScreen = 'Purchase';
      else if (meta.category === 'stock') targetScreen = 'Products';
    }

    return (
      <TouchableOpacity
        activeOpacity={0.7}
        onPress={() => {
          if (!item.isRead) markAsRead(item.id);
          if (targetScreen) {
            handleNavigate(targetScreen, notifData?.params);
          }
        }}
        style={{ marginBottom: Spacing.sm }}
      >
        <GlassCard padding={12} style={{ ...styles.card, ...(!item.isRead ? styles.unreadCard : {}) }}>
          <View style={styles.cardRow}>
            {/* Ikon kategori */}
            <View style={[styles.iconCircle, { backgroundColor: meta.color + '18' }]}>
              <Ionicons name={meta.icon} size={18} color={meta.color} />
            </View>

            <View style={{ flex: 1 }}>
              <View style={styles.cardHeader}>
                <Text style={[styles.cardTitle, !item.isRead && { fontWeight: 'bold' }]} numberOfLines={2}>
                  {title}
                </Text>
                {!item.isRead && <View style={[styles.unreadDot, { backgroundColor: meta.color }]} />}
                {/* WS-2: hapus per item — dulu tidak ada; hanya ada
                    "Bersihkan Terbaca" yang gagal diam-diam. */}
                <TouchableOpacity
                  onPress={() => handleDeleteOne(item.id, title)}
                  hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                  style={styles.deleteBtn}
                  accessibilityRole="button"
                  accessibilityLabel={`Hapus notifikasi ${title}`}
                >
                  <Ionicons name="trash-outline" size={16} color={Colors.error} />
                </TouchableOpacity>
              </View>
              {!!body && (
                <Text style={styles.cardBody} numberOfLines={3}>{body}</Text>
              )}
              <View style={styles.cardFooter}>
                <Text style={styles.cardDate} numberOfLines={1}>{formatDate(item.date)}</Text>
                {targetScreen && (
                  <Text style={[styles.tapHint, { color: meta.color }]} numberOfLines={1}>Ketuk untuk membuka →</Text>
                )}
              </View>
            </View>
          </View>
        </GlassCard>
      </TouchableOpacity>
    );
  };

  return (
    <SafeAreaView style={styles.container}>
      {/* Header */}
      <View style={styles.header}>
        <TouchableOpacity
          onPress={() => navigation.goBack()}
          style={styles.backBtn}
          hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
          accessibilityRole="button"
          accessibilityLabel="Kembali"
        >
          <Ionicons name="arrow-back" size={24} color={Colors.textPrimary} />
        </TouchableOpacity>
        <View style={{ flex: 1 }}>
          <Text style={styles.headerTitle}>PUSAT NOTIFIKASI</Text>
          {unreadCount > 0 && (
            <Text style={styles.headerSubtitle}>{unreadCount} belum dibaca</Text>
          )}
        </View>
        <View style={{ width: 32 }} />
      </View>

      {/* UI-129 (kat. D): banner kalau notifikasi remote gagal dimuat. */}
      {remoteError && (
        <View style={styles.remoteErrorBanner} accessibilityRole="alert">
          <Ionicons name="cloud-offline-outline" size={18} color={Colors.error} />
          <Text style={styles.remoteErrorText} numberOfLines={2}>
            Notifikasi terbaru gagal dimuat. Yang tampil hanya yang tersimpan di HP.
          </Text>
          <TouchableOpacity
            style={styles.remoteErrorRetryBtn}
            onPress={onRefresh}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            accessibilityRole="button"
            accessibilityLabel="Coba lagi memuat notifikasi"
          >
            <Text style={styles.remoteErrorRetryBtnText}>Coba Lagi</Text>
          </TouchableOpacity>
        </View>
      )}

      {/* Category Filter Pills Container */}
      <View style={styles.categoryWrapper}>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.categoryScroll}
        >
          {CATEGORIES.map((cat) => {
            const isActive = activeFilter === cat.key;
            return (
              <TouchableOpacity
                key={cat.key}
                activeOpacity={0.8}
                style={[
                  styles.categoryBtn,
                  isActive
                    ? { backgroundColor: cat.color, borderColor: cat.color }
                    : { backgroundColor: Colors.surface, borderColor: Colors.border },
                ]}
                onPress={() => setActiveFilter(cat.key)}
                accessibilityRole="button"
                accessibilityState={{ selected: isActive }}
                accessibilityLabel={`Filter notifikasi: ${cat.label}`}
              >
                <Ionicons
                  name={cat.icon}
                  size={15}
                  color={isActive ? '#FFFFFF' : cat.color}
                />
                <Text
                  style={[
                    styles.categoryBtnText,
                    isActive
                      ? { color: '#FFFFFF', fontWeight: 'bold' }
                      : { color: Colors.textSecondary },
                  ]}
                >
                  {cat.label}
                </Text>
              </TouchableOpacity>
            );
          })}
        </ScrollView>
      </View>

      <View style={styles.actionsRow}>
        <TouchableOpacity
          onPress={handleMarkAllAsRead}
          style={styles.actionBtn}
          accessibilityRole="button"
          accessibilityLabel="Tandai semua notifikasi sudah dibaca"
        >
          <Ionicons name="checkmark-done" size={16} color={Colors.primaryStart} />
          <Text style={styles.actionBtnText}>Baca Semua</Text>
        </TouchableOpacity>
        <TouchableOpacity
          onPress={handleClearRead}
          style={[styles.actionBtn, { borderColor: Colors.error }]}
          accessibilityRole="button"
          accessibilityLabel="Bersihkan notifikasi yang sudah dibaca"
        >
          <Ionicons name="trash-outline" size={16} color={Colors.error} />
          <Text style={[styles.actionBtnText, { color: Colors.error }]}>Bersihkan Terbaca</Text>
        </TouchableOpacity>
      </View>

      <TouchableOpacity
        onPress={handleTestNotification}
        disabled={testingNotif}
        style={styles.testBtn}
        accessibilityRole="button"
        accessibilityLabel="Tes notifikasi"
      >
        <Ionicons name="notifications-outline" size={16} color="#FFFFFF" />
        <Text style={styles.testBtnText}>{testingNotif ? 'Mengirim tes...' : 'Tes Notifikasi'}</Text>
      </TouchableOpacity>

      <FlatList
            removeClippedSubviews={true}
            initialNumToRender={15}
            maxToRenderPerBatch={10}
            windowSize={5}
        data={filteredNotifications}
        keyExtractor={(item) => item.id}
        renderItem={renderItem}
        contentContainerStyle={styles.listContent}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={Colors.primaryStart} />
        }
        ListEmptyComponent={
          <View style={styles.emptyContainer}>
            <Ionicons name="notifications-off-outline" size={48} color={Colors.textTertiary} />
            <Text style={styles.emptyText}>
              {activeFilter ? `Tidak ada notifikasi kategori ini.` : 'Tidak ada notifikasi baru.'}
            </Text>
            <Text style={styles.emptySubText}>Notifikasi yang lebih lama dari 3 hari akan dihapus otomatis.</Text>
          </View>
        }
      />
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: 'transparent' },  // WS-6: tembus ke AppBackground app-wide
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
  backBtn: { padding: 12 },
  // UI-129 (kat. D): banner error notifikasi remote.
  remoteErrorBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: Colors.error + '12',
    paddingHorizontal: Spacing.lg,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderColor: Colors.error + '20',
  },
  remoteErrorText: {
    flex: 1,
    fontSize: FontSize.xs,
    color: Colors.error,
    fontWeight: FontWeight.medium,
  },
  remoteErrorRetryBtn: {
    backgroundColor: Colors.error,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: BorderRadius.sm,
  },
  remoteErrorRetryBtnText: {
    color: '#fff',
    fontSize: 11,
    fontWeight: 'bold',
  },
  headerTitle: {
    fontSize: FontSize.md,
    fontWeight: FontWeight.bold,
    color: Colors.textPrimary,
    letterSpacing: 0.5,
  },
  headerSubtitle: {
    fontSize: 10,
    color: Colors.primaryStart,
    fontWeight: FontWeight.semibold,
  },
  // Category Filter
  categoryWrapper: {
    backgroundColor: Colors.surface,
    borderBottomWidth: 1,
    borderColor: Colors.border,
  },
  categoryScroll: {
    paddingHorizontal: Spacing.lg,
    paddingVertical: 10,
    gap: 8,
    alignItems: 'center',
  },
  categoryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 14,
    height: 36,
    borderWidth: 1,
    borderColor: Colors.border,
    borderRadius: 18,
    backgroundColor: Colors.surface,
    flexShrink: 0,
  },
  categoryBtnText: {
    fontSize: 12,
    fontWeight: FontWeight.semibold,
    color: Colors.textSecondary,
  },
  actionsRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingHorizontal: Spacing.lg,
    paddingVertical: Spacing.sm,
  },
  actionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 8,
    minHeight: 44,
    borderWidth: 1,
    borderColor: Colors.primaryStart,
    borderRadius: BorderRadius.sm,
  },
  actionBtnText: {
    fontSize: FontSize.xs,
    color: Colors.primaryStart,
    fontWeight: 'bold',
  },
  testBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    marginHorizontal: Spacing.lg,
    marginBottom: Spacing.sm,
    paddingVertical: 12,
    minHeight: 48,
    borderRadius: BorderRadius.sm,
    backgroundColor: Colors.primaryStart,
  },
  testBtnText: {
    fontSize: FontSize.xs,
    color: '#FFFFFF',
    fontWeight: 'bold',
  },
  listContent: {
    paddingHorizontal: Spacing.lg,
    paddingTop: Spacing.sm,
    paddingBottom: Spacing.xl,
  },
  card: {
    borderLeftWidth: 3,
    borderLeftColor: 'transparent',
    marginBottom: 0,
  },
  unreadCard: {
    borderLeftColor: Colors.primaryStart,
    backgroundColor: Colors.primaryStart + '06',
  },
  cardRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: Spacing.sm,
  },
  iconCircle: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 2,
  },
  cardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: 2,
  },
  cardTitle: {
    fontSize: FontSize.sm,
    color: Colors.textPrimary,
    flex: 1,
    lineHeight: 18,
  },
  unreadDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: Colors.primaryStart,
    marginLeft: 8,
    marginTop: 4,
  },
  deleteBtn: {
    padding: 4,
    marginLeft: 8,
    marginTop: 0,
  },
  cardBody: {
    fontSize: FontSize.xs,
    color: Colors.textSecondary,
    marginBottom: 6,
    lineHeight: 17,
  },
  cardDate: {
    fontSize: 10,
    color: Colors.textTertiary,
    flexShrink: 1,
  },
  cardFooter: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 2,
  },
  tapHint: {
    fontSize: 10,
    color: Colors.primaryStart,
    fontStyle: 'italic',
    flexShrink: 1,
    marginLeft: 8,
  },
  emptyContainer: {
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 64,
    padding: 32,
  },
  emptyText: {
    fontSize: FontSize.sm,
    color: Colors.textSecondary,
    fontWeight: 'bold',
    marginTop: 16,
    textAlign: 'center',
  },
  emptySubText: {
    fontSize: 11,
    color: Colors.textTertiary,
    textAlign: 'center',
    marginTop: 8,
  },
});

import React, { useState, useCallback, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  ActivityIndicator,
  Alert,
  Platform,
  BackHandler,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useNavigation, useFocusEffect } from '@react-navigation/native';
import { Colors, Spacing, FontSize, FontWeight, BorderRadius } from '../constants/theme';
import { GlassCard } from '../components/ui';
import { AppToast } from '../utils/toast';
import { clampProgressPercent } from '../utils/displayGuards';
import {
  checkForUpdate,
  downloadApk,
  cancelActiveDownload,
  installApk,
  formatBytes,
  CURRENT_VERSION,
  CURRENT_VERSION_CODE,
  UPDATE_MANIFEST_URL,
  UpdateManifest,
  DownloadProgress,
} from '../services/update.service';

type UpdateState =
  | { status: 'idle' }
  | { status: 'checking' }
  | { status: 'no_update' }
  | { status: 'update_available'; manifest: UpdateManifest }
  | { status: 'downloading'; progress: DownloadProgress; manifest: UpdateManifest }
  | { status: 'downloaded'; apkPath: string; manifest: UpdateManifest }
  | { status: 'error'; message: string };

export const AppUpdateScreen: React.FC = () => {
  const navigation = useNavigation<any>();
  const [state, setState] = useState<UpdateState>({ status: 'idle' });
  // Ronde 3 (UI-147): flag batal — janji download yang sedang jalan
  // tetap resolve belakangan; tanpa flag ini ia akan menimpa state
  // dengan 'error' sesudah pengguna membatalkan.
  const downloadCancelledRef = useRef(false);

  // Ronde 3 (D-45/D-46): tombol Back Android. Selama download berjalan,
  // keluar layar akan meninggalkan download tanpa status — tahan dan
  // arahkan ke tombol batal. Update wajib juga tidak bisa dilewati
  // lewat Back (tombol kembali header sudah disembunyikan).
  useFocusEffect(
    useCallback(() => {
      const onBackPress = () => {
        if (state.status === 'downloading') {
          AppToast.info('Download Berjalan', 'Batalkan download dulu bila ingin keluar dari layar ini.');
          return true;
        }
        if (
          (state.status === 'update_available' || state.status === 'downloaded') &&
          state.manifest.mandatory === true
        ) {
          AppToast.info('Pembaruan Wajib', 'Selesaikan pembaruan wajib ini sebelum keluar.');
          return true;
        }
        return false;
      };
      const sub = BackHandler.addEventListener('hardwareBackPress', onBackPress);
      return () => sub.remove();
    }, [state]),
  );

  const isManifestConfigured = !UPDATE_MANIFEST_URL.includes('GANTI_DENGAN_FILE_ID');

  // Pembaruan wajib (manifest.mandatory === true) TIDAK BOLEH dilewati dari
  // layar ini: tombol "Lewati" / "Install Nanti" disembunyikan dan tombol
  // kembali di header dimatikan selama update wajib masih menunggu.
  // (Bukan paksaan mutlak — user tetap bisa menutup aplikasi dari Android —
  // tapi dari dalam layar update tidak ada jalan untuk mengabaikannya.)
  const isMandatoryPending =
    (state.status === 'update_available' || state.status === 'downloaded') &&
    state.manifest.mandatory === true;

  const handleCheckUpdate = useCallback(async () => {
    if (!isManifestConfigured) {
      Alert.alert(
        'Belum Dikonfigurasi',
        'URL manifest belum diatur. Hubungi developer untuk mengkonfigurasi pembaruan otomatis.',
        [{ text: 'OK' }],
      );
      return;
    }

    setState({ status: 'checking' });
    try {
      const manifest = await checkForUpdate();
      if (manifest) {
        setState({ status: 'update_available', manifest });
      } else {
        setState({ status: 'no_update' });
      }
    } catch (e: any) {
      setState({ status: 'error', message: e?.message || 'Gagal menghubungi server.' });
    }
  }, [isManifestConfigured]);

  const handleDownload = useCallback(async (manifest: UpdateManifest) => {
    downloadCancelledRef.current = false;
    setState({ status: 'downloading', progress: { bytesWritten: 0, totalBytesExpected: 0, fraction: 0 }, manifest });

    const apkPath = await downloadApk(manifest.apkUrl, (progress) => {
      if (downloadCancelledRef.current) return;
      setState({ status: 'downloading', progress, manifest });
    }, manifest.sha256);

    // Ronde 3 (UI-147): download dibatalkan — jangan timpa state
    // 'update_available' yang sudah dipulihkan tombol batal.
    if (downloadCancelledRef.current) return;
    if (apkPath) {
      setState({ status: 'downloaded', apkPath, manifest });
      AppToast.success('Download Selesai', 'APK berhasil diunduh. Klik "Install Sekarang" untuk memperbarui.');
    } else {
      setState({ status: 'error', message: 'Gagal mengunduh APK. Cek koneksi internet Anda.' });
    }
  }, []);

  // Ronde 3 (UI-147/D-44): tombol batal download. Update wajib tidak
  // boleh dibatalkan (manifest.mandatory) — tombol hanya tampil untuk
  // update biasa.
  const handleCancelDownload = useCallback((manifest: UpdateManifest) => {
    downloadCancelledRef.current = true;
    cancelActiveDownload();
    setState({ status: 'update_available', manifest });
    AppToast.info('Download Dibatalkan', 'Unduhan dibatalkan. Anda bisa mengunduh lagi kapan saja.');
  }, []);

  const handleInstall = useCallback(async (apkPath: string) => {
    Alert.alert(
      'Konfirmasi Install',
      'Aplikasi akan ditutup dan installer akan dibuka. Pastikan Anda mengizinkan "Install dari sumber tidak dikenal" jika diminta. Lanjutkan?',
      [
        { text: 'Batal', style: 'cancel' },
        {
          text: 'Install Sekarang',
          onPress: async () => {
            await installApk(apkPath);
          },
        },
      ],
    );
  }, []);

  const renderContent = () => {
    switch (state.status) {
      case 'idle':
        return (
          <View style={styles.idleContainer}>
            <View style={styles.iconCircle}>
              <Ionicons name="cloud-download-outline" size={48} color={Colors.primaryStart} />
            </View>
            <Text style={styles.idleTitle}>Cek Pembaruan Aplikasi</Text>
            <Text style={styles.idleDesc}>
              Tekan tombol di bawah untuk memeriksa apakah ada versi terbaru yang tersedia.
              Download dan install langsung dari sini.
            </Text>
            <TouchableOpacity style={styles.checkBtn} onPress={handleCheckUpdate} accessibilityRole="button" accessibilityLabel="Cek pembaruan aplikasi">
              <Ionicons name="search-outline" size={18} color="#fff" />
              <Text style={styles.checkBtnText}>Cek Pembaruan</Text>
            </TouchableOpacity>
          </View>
        );

      case 'checking':
        return (
          <View style={styles.centeredBox}>
            <ActivityIndicator size="large" color={Colors.primaryStart} />
            <Text style={styles.statusText}>Memeriksa versi terbaru...</Text>
          </View>
        );

      case 'no_update':
        return (
          <View style={styles.centeredBox}>
            <View style={[styles.iconCircle, { backgroundColor: Colors.success + '18' }]}>
              <Ionicons name="checkmark-circle-outline" size={48} color={Colors.success} />
            </View>
            <Text style={[styles.idleTitle, { color: Colors.success }]}>Aplikasi Sudah Terbaru!</Text>
            <Text style={styles.idleDesc}>Anda menggunakan versi terbaru dari aplikasi ini.</Text>
            <TouchableOpacity style={[styles.checkBtn, { backgroundColor: Colors.textTertiary }]} onPress={handleCheckUpdate} accessibilityRole="button" accessibilityLabel="Cek ulang pembaruan">
              <Ionicons name="refresh-outline" size={18} color="#fff" />
              <Text style={styles.checkBtnText}>Cek Ulang</Text>
            </TouchableOpacity>
          </View>
        );

      case 'update_available': {
        const { manifest } = state;
        return (
          <View style={styles.updateContainer}>
            <View style={[styles.iconCircle, { backgroundColor: Colors.warning + '18' }]}>
              <Ionicons name="arrow-up-circle-outline" size={48} color={Colors.warning} />
            </View>
            <Text style={[styles.idleTitle, { color: Colors.warning }]}>
              Pembaruan Tersedia!
            </Text>

            <GlassCard padding={16} style={styles.manifestCard}>
              <View style={styles.versionRow}>
                <View style={styles.versionBox}>
                  <Text style={styles.versionLabel}>Versi Saat Ini</Text>
                  <Text style={styles.versionValue} numberOfLines={1}>v{CURRENT_VERSION}</Text>
                </View>
                <Ionicons name="arrow-forward" size={20} color={Colors.textTertiary} />
                <View style={styles.versionBox}>
                  <Text style={styles.versionLabel}>Versi Terbaru</Text>
                  <Text style={[styles.versionValue, { color: Colors.success }]} numberOfLines={1}>v{manifest.version}</Text>
                </View>
              </View>

              {manifest.mandatory && (
                <View style={styles.mandatoryBadge}>
                  <Ionicons name="warning-outline" size={14} color={Colors.error} />
                  <Text style={styles.mandatoryText}>Pembaruan Wajib</Text>
                </View>
              )}

              {!!manifest.releaseNotes && (
                <View style={styles.releaseNotesBox}>
                  <Text style={styles.releaseNotesLabel}>Catatan Pembaruan:</Text>
                  <Text style={styles.releaseNotes}>{manifest.releaseNotes}</Text>
                </View>
              )}
            </GlassCard>

            <TouchableOpacity
              style={[styles.checkBtn, { backgroundColor: Colors.success }]}
              onPress={() => handleDownload(manifest)}
              accessibilityRole="button"
              accessibilityLabel="Download dan update sekarang"
            >
              <Ionicons name="download-outline" size={18} color="#fff" />
              <Text style={styles.checkBtnText}>Download & Update Sekarang</Text>
            </TouchableOpacity>

            {!manifest.mandatory && (
              <TouchableOpacity
                style={[styles.checkBtn, { backgroundColor: Colors.textTertiary, marginTop: 8 }]}
                onPress={() => setState({ status: 'idle' })}
                accessibilityRole="button"
                accessibilityLabel="Lewati pembaruan"
              >
                <Text style={styles.checkBtnText}>Lewati</Text>
              </TouchableOpacity>
            )}
          </View>
        );
      }

      case 'downloading': {
        const { progress, manifest } = state;
        // UI-136 (kat. D): persen dijepit 0–100 oleh clampProgressPercent
        // (lihat src/utils/displayGuards.ts + testnya).
        const pct = clampProgressPercent(progress.fraction);
        return (
          <View style={styles.centeredBox}>
            <View style={[styles.iconCircle, { backgroundColor: Colors.primaryStart + '18' }]}>
              <Ionicons name="cloud-download-outline" size={48} color={Colors.primaryStart} />
            </View>
            <Text style={styles.idleTitle}>Mengunduh Pembaruan...</Text>

            {/* Progress Bar */}
            <View style={styles.progressBarContainer}>
              <View style={[styles.progressBarFill, { width: `${pct}%` as any }]} />
            </View>

            <Text style={styles.progressText}>
              {pct}% —{' '}
              {progress.totalBytesExpected > 0
                ? `${formatBytes(progress.bytesWritten)} / ${formatBytes(progress.totalBytesExpected)}`
                : formatBytes(progress.bytesWritten)}
            </Text>
            <Text style={styles.statusText}>Jangan tutup aplikasi selama proses ini...</Text>
            {/* Ronde 3 (UI-147/D-44): batalkan download (update biasa). */}
            {!manifest.mandatory && (
              <TouchableOpacity
                style={[styles.checkBtn, { backgroundColor: Colors.error }]}
                onPress={() => handleCancelDownload(manifest)}
                accessibilityRole="button"
                accessibilityLabel="Batalkan download"
              >
                <Ionicons name="close-circle-outline" size={18} color="#fff" />
                <Text style={styles.checkBtnText}>Batalkan Download</Text>
              </TouchableOpacity>
            )}
          </View>
        );
      }

      case 'downloaded': {
        const { apkPath, manifest } = state;
        return (
          <View style={styles.centeredBox}>
            <View style={[styles.iconCircle, { backgroundColor: Colors.success + '18' }]}>
              <Ionicons name="checkmark-done-circle-outline" size={48} color={Colors.success} />
            </View>
            <Text style={[styles.idleTitle, { color: Colors.success }]}>Download Selesai!</Text>
            <Text style={styles.idleDesc}>
              APK versi {manifest.version} berhasil diunduh. Klik tombol di bawah untuk memulai instalasi.
            </Text>
            <TouchableOpacity
              style={[styles.checkBtn, { backgroundColor: Colors.success }]}
              onPress={() => handleInstall(apkPath)}
              accessibilityRole="button"
              accessibilityLabel="Install sekarang"
            >
              <Ionicons name="arrow-down-circle-outline" size={18} color="#fff" />
              <Text style={styles.checkBtnText}>Install Sekarang</Text>
            </TouchableOpacity>
            {!manifest.mandatory && (
              <TouchableOpacity
                style={[styles.checkBtn, { backgroundColor: Colors.textTertiary, marginTop: 8 }]}
                onPress={() => setState({ status: 'idle' })}
                accessibilityRole="button"
                accessibilityLabel="Install nanti"
              >
                <Text style={styles.checkBtnText}>Install Nanti</Text>
              </TouchableOpacity>
            )}
          </View>
        );
      }

      case 'error':
        return (
          <View style={styles.centeredBox}>
            <View style={[styles.iconCircle, { backgroundColor: Colors.error + '18' }]}>
              <Ionicons name="alert-circle-outline" size={48} color={Colors.error} />
            </View>
            <Text style={[styles.idleTitle, { color: Colors.error }]}>Gagal Memperbarui</Text>
            <Text style={styles.idleDesc}>{state.message}</Text>
            <TouchableOpacity style={styles.checkBtn} onPress={handleCheckUpdate} accessibilityRole="button" accessibilityLabel="Coba lagi cek pembaruan">
              <Ionicons name="refresh-outline" size={18} color="#fff" />
              <Text style={styles.checkBtnText}>Coba Lagi</Text>
            </TouchableOpacity>
          </View>
        );

      default:
        return null;
    }
  };

  return (
    <SafeAreaView style={styles.container}>
      {/* Header */}
      <View style={styles.header}>
        {isMandatoryPending ? (
          <View style={{ width: 32 }} />
        ) : (
          <TouchableOpacity
            onPress={() => navigation.goBack()}
            style={styles.backBtn}
            hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
            accessibilityRole="button"
            accessibilityLabel="Kembali"
          >
            <Ionicons name="arrow-back" size={24} color={Colors.textPrimary} />
          </TouchableOpacity>
        )}
        <Text style={styles.headerTitle}>PEMBARUAN APLIKASI</Text>
        <View style={{ width: 32 }} />
      </View>

      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
      >
        {/* Current Version Info */}
        <GlassCard padding={16} style={styles.versionInfoCard}>
          <View style={styles.versionInfoRow}>
            <View style={[styles.appIconBox, { backgroundColor: Colors.primaryStart + '15' }]}>
              <Ionicons name="phone-portrait-outline" size={28} color={Colors.primaryStart} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.appName}>TB Masdar Utama Mobile</Text>
              <Text style={styles.currentVersionText}>
                Versi {CURRENT_VERSION} (Build {CURRENT_VERSION_CODE})
              </Text>
              <Text style={styles.platformText}>
                Platform: {Platform.OS === 'android' ? 'Android' : Platform.OS}
              </Text>
            </View>
          </View>
        </GlassCard>

        {/* Main Content */}
        {renderContent()}

        {/* Info Box */}
        <GlassCard padding={16} style={styles.infoCard}>
          <View style={styles.infoRow}>
            <Ionicons name="information-circle-outline" size={18} color={Colors.info} />
            <Text style={styles.infoText}>
              Pembaruan diunduh langsung dari Google Drive resmi tim developer.
              Pastikan koneksi internet stabil saat mengunduh.
              Proses install mungkin meminta izin "Install dari sumber tidak dikenal".
            </Text>
          </View>
        </GlassCard>
      </ScrollView>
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
  headerTitle: {
    fontSize: FontSize.md,
    fontWeight: FontWeight.bold,
    color: Colors.textPrimary,
    letterSpacing: 0.5,
  },
  content: {
    padding: Spacing.lg,
    paddingBottom: 40,
    gap: Spacing.lg,
  },
  versionInfoCard: { marginBottom: 0 },
  versionInfoRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
  },
  appIconBox: {
    width: 52,
    height: 52,
    borderRadius: BorderRadius.lg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  appName: {
    fontSize: FontSize.md,
    fontWeight: FontWeight.bold,
    color: Colors.textPrimary,
  },
  currentVersionText: {
    fontSize: FontSize.sm,
    color: Colors.primaryStart,
    fontWeight: FontWeight.semibold,
    marginTop: 2,
  },
  platformText: {
    fontSize: 11,
    color: Colors.textTertiary,
    marginTop: 2,
  },
  idleContainer: {
    alignItems: 'center',
    paddingVertical: Spacing.xl,
    gap: Spacing.lg,
  },
  centeredBox: {
    alignItems: 'center',
    paddingVertical: Spacing.xl,
    gap: Spacing.lg,
  },
  updateContainer: {
    alignItems: 'center',
    gap: Spacing.md,
  },
  iconCircle: {
    width: 88,
    height: 88,
    borderRadius: 44,
    backgroundColor: Colors.primaryStart + '15',
    alignItems: 'center',
    justifyContent: 'center',
  },
  idleTitle: {
    fontSize: FontSize.xl,
    fontWeight: FontWeight.bold,
    color: Colors.textPrimary,
    textAlign: 'center',
  },
  idleDesc: {
    fontSize: FontSize.sm,
    color: Colors.textSecondary,
    textAlign: 'center',
    lineHeight: 20,
    paddingHorizontal: Spacing.lg,
  },
  statusText: {
    fontSize: FontSize.sm,
    color: Colors.textTertiary,
    textAlign: 'center',
    fontStyle: 'italic',
  },
  checkBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: Colors.primaryStart,
    paddingVertical: 14,
    paddingHorizontal: 32,
    borderRadius: BorderRadius.lg,
    minWidth: 220,
    alignSelf: 'center',
  },
  checkBtnText: {
    color: '#fff',
    fontWeight: FontWeight.bold,
    fontSize: FontSize.md,
  },
  manifestCard: {
    width: '100%',
    marginVertical: Spacing.sm,
  },
  versionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.lg,
    marginBottom: Spacing.md,
  },
  versionBox: {
    alignItems: 'center',
    gap: 4,
    flexShrink: 1,
  },
  versionLabel: {
    fontSize: 11,
    color: Colors.textTertiary,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  versionValue: {
    fontSize: FontSize.lg,
    fontWeight: FontWeight.bold,
    color: Colors.textPrimary,
  },
  mandatoryBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: Colors.error + '12',
    borderRadius: BorderRadius.sm,
    padding: 8,
    marginBottom: Spacing.sm,
  },
  mandatoryText: {
    fontSize: FontSize.xs,
    fontWeight: FontWeight.bold,
    color: Colors.error,
  },
  releaseNotesBox: {
    backgroundColor: Colors.background,
    borderRadius: BorderRadius.md,
    padding: Spacing.md,
    marginTop: Spacing.sm,
  },
  releaseNotesLabel: {
    fontSize: FontSize.xs,
    fontWeight: FontWeight.bold,
    color: Colors.textSecondary,
    marginBottom: 6,
  },
  releaseNotes: {
    fontSize: FontSize.xs,
    color: Colors.textSecondary,
    lineHeight: 18,
  },
  progressBarContainer: {
    width: '80%',
    height: 10,
    backgroundColor: Colors.border,
    borderRadius: 5,
    overflow: 'hidden',
  },
  progressBarFill: {
    height: '100%',
    backgroundColor: Colors.primaryStart,
    borderRadius: 5,
  },
  progressText: {
    fontSize: FontSize.sm,
    color: Colors.textPrimary,
    fontWeight: FontWeight.semibold,
  },
  infoCard: { marginTop: 0 },
  infoRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
  },
  infoText: {
    flex: 1,
    fontSize: 11,
    color: Colors.textTertiary,
    lineHeight: 17,
  },
  // WS-6: DIHAPUS — style border ("re-use from DeviceSettings") tidak
  // pernah dipakai di layar ini.
});

export default AppUpdateScreen;

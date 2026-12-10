import React, { useState, useEffect, useRef, useCallback, Component, ErrorInfo, ReactNode } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  ActivityIndicator,
  Alert,
  Platform,
  Linking,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useNavigation, useFocusEffect } from '@react-navigation/native';
import { Colors, Spacing, FontSize, FontWeight, BorderRadius } from '../constants/theme';
import { GlassCard } from '../components/ui';
import { printerService, PrinterType, BleNotEnabledError, BlePermissionError } from '../services/printer.service';
import { AppToast } from '../utils/toast';
import { acquirePrintLock, releasePrintLock } from '../utils/printLock';
import * as IntentLauncher from 'expo-intent-launcher';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

class DeviceSettingsErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, errorMessage: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { hasError: true, errorMessage: error?.message || 'Terjadi kesalahan tidak terduga' };
  }

  componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.warn('[DeviceSettingsErrorBoundary] Caught error:', error, errorInfo);
  }

  render() {
    if (this.state.hasError) {
      return (
        <SafeAreaView style={{ flex: 1, backgroundColor: 'transparent', padding: 20, justifyContent: 'center', alignItems: 'center' }}>
          <Ionicons name="alert-circle-outline" size={48} color={Colors.error} />
          <Text style={{ fontSize: FontSize.md, fontWeight: 'bold', color: Colors.textPrimary, marginTop: 12, textAlign: 'center' }}>
            Gagal Memuat Pengaturan Perangkat
          </Text>
          <Text style={{ fontSize: FontSize.xs, color: Colors.textSecondary, marginTop: 8, textAlign: 'center', marginHorizontal: 20 }}>
            {this.state.errorMessage}
          </Text>
          <TouchableOpacity
            style={{ marginTop: 20, backgroundColor: Colors.primaryStart, paddingHorizontal: 20, paddingVertical: 12, minHeight: 48, borderRadius: BorderRadius.md }}
            onPress={() => this.setState({ hasError: false, errorMessage: '' })}
            accessibilityRole="button"
            accessibilityLabel="Coba lagi memuat pengaturan perangkat"
          >
            <Text style={{ color: '#fff', fontWeight: 'bold' }}>Coba Lagi</Text>
          </TouchableOpacity>
        </SafeAreaView>
      );
    }
    return this.props.children;
  }
}

const DeviceSettingsContent: React.FC = () => {
  const navigation = useNavigation<any>();
  const isMounted = useRef(true);
  const [scanning, setScanning] = useState(false);
  const [initializing, setInitializing] = useState(false);
  const [activePrinter, setActivePrinter] = useState<any>(null);
  const [bleDevices, setBleDevices] = useState<any[]>([]);
  const [usbDevices, setUsbDevices] = useState<any[]>([]);
  const [bleError, setBleError] = useState<string | null>(null);
  const [permGranted, setPermGranted] = useState(true);
  // UI-134 (kat. D): menghubungkan printer dulu memakai flag `scanning`
  // yang sama — kartu Bluetooth menampilkan "Sedang mencari perangkat..."
  // padahal sedang menghubungkan. Sekarang ada flag sendiri.
  const [connecting, setConnecting] = useState(false);
  // WS-2: true di Android 14+ — modul USB library tidak boleh disentuh di
  // OS ini (init-nya melempar SecurityException yang mematikan aplikasi).
  // Kartu USB menampilkan penjelasan, bukan spinner / daftar kosong.
  const [usbBlocked] = useState(() => printerService.isUsbBlockedByOs());
  const [bluetoothEnabled, setBluetoothEnabled] = useState<boolean | null>(null); // null = unknown
  // loadError: kegagalan tak terduga saat mount (mis. exception di luar
  // alur izin/scan). Ditampilkan sebagai banner — layar TIDAK PERNAH boleh
  // blank tanpa penjelasan.
  const [loadError, setLoadError] = useState<string | null>(null);
  // Cegah dua scan tumpang tindih (mount effect + focus effect + tombol
  // refresh bisa terpanggil bersamaan). Panggilan native getDeviceList
  // bersamaan ke adapter singleton library bukan perilaku yang aman.
  const scanInProgress = useRef(false);

  // Cleanup isMounted on unmount
  useEffect(() => {
    isMounted.current = true;
    return () => { isMounted.current = false; };
  }, []);

  // Request permissions and scan on mount - screen always renders, no blank
  useEffect(() => {
    requestPermissionsAndInit();
  }, []);

  // Kembali dari Pengaturan Bluetooth sistem (atau Pengaturan Aplikasi) —
  // muat ulang daftar perangkat otomatis, pengguna tidak perlu tekan refresh.
  // Lewati pemanggilan pertama (sudah ditangani effect mount di atas).
  const focusCountRef = useRef(0);
  useFocusEffect(
    useCallback(() => {
      focusCountRef.current += 1;
      if (focusCountRef.current <= 1) return;
      (async () => {
        try {
          const granted = await printerService.hasBlePermission();
          if (granted) {
            if (!permGranted) setPermGranted(true);
            scanDevices();
          } else if (permGranted) {
            setPermGranted(false);
          }
        } catch (e) {
          console.warn('[DeviceSettings] Focus refresh error:', e);
        }
      })();
    }, [permGranted])
  );

  const requestPermissionsAndInit = async () => {
    // FIX (Nov 2026): JANGAN lanjut scan kalau izin ditolak. Dulu kode
    // sengaja "selalu lanjutkan init meski izin ditolak" — di Android 12+
    // getBondedDevices() tanpa BLUETOOTH_CONNECT melempar SecurityException
    // native yang tidak bisa ditangkap JS, runtime mati, layar jadi abu-abu.
    // Seluruh alur mount dibungkus try/catch: kegagalan tak terduga harus
    // tampil sebagai banner loadError, bukan layar diam/blank.
    try {
      setLoadError(null);
      const granted = await printerService.requestBlePermission();
      if (isMounted.current) setPermGranted(granted);
      if (!granted) {
        // Berhenti di sini: kotak izin di bawah yang tampil, bukan scan.
        return;
      }

      await initAndScan();
    } catch (e: any) {
      console.warn('[DeviceSettings] requestPermissionsAndInit error:', e);
      if (isMounted.current) {
        setLoadError(e?.message || 'Gagal memuat pengaturan perangkat.');
      }
    }
  };

  // Buka pengaturan Bluetooth Android
  const openBluetoothSettings = async () => {
    try {
      if (Platform.OS === 'android') {
        await IntentLauncher.startActivityAsync(
          IntentLauncher.ActivityAction.BLUETOOTH_SETTINGS
        );
      } else {
        await Linking.openURL('App-Prefs:Bluetooth');
      }
    } catch (e) {
      // Fallback ke Settings umum
      try {
        if (Platform.OS === 'android') {
          await IntentLauncher.startActivityAsync(
            'android.settings.SETTINGS'
          );
        }
      } catch {}
    }
  };

  const initAndScan = async () => {
    if (!isMounted.current) return;
    setInitializing(true);
    setBleError(null);
    try {
      await printerService.init();
      if (isMounted.current) setActivePrinter(printerService.getActivePrinter());
    } catch (e: any) {
      console.warn('[DeviceSettings] Init error (non-blocking):', e?.message);
    } finally {
      if (isMounted.current) setInitializing(false);
    }
    // Scan terpisah — tidak blokir render screen
    await scanDevices();
    // Pulihkan printer tersimpan SETELAH scan, di latar belakang, tanpa
    // di-await: reconnect BLE memanggil BluetoothSocket.connect() native
    // yang BLOCKING tanpa timeout — kalau printer mati / di luar jangkauan,
    // thread native tertahan dan scan berikutnya ikut antre (layar diam).
    // Status printer aktif di-refresh begitu pemulihan selesai.
    printerService.restoreSavedPrinter().then(() => {
      if (isMounted.current) setActivePrinter(printerService.getActivePrinter());
    });
  };

  const scanDevices = async () => {
    if (!isMounted.current) return;
    // Jangan tumpuk dua scan (mount + focus + tombol refresh).
    if (scanInProgress.current) return;
    scanInProgress.current = true;
    try {
      await scanDevicesInner();
    } finally {
      scanInProgress.current = false;
    }
  };

  const scanDevicesInner = async () => {
    if (!isMounted.current) return;
    // Gerbang izin: jangan sentuh modul BLE native tanpa izin.
    if (!(await printerService.hasBlePermission())) {
      if (isMounted.current) {
        setPermGranted(false);
        setBleDevices([]);
        setScanning(false);
      }
      return;
    }
    setScanning(true);
    setBleError(null);
    setBluetoothEnabled(null); // reset saat scan ulang
    try {
      const [bles, usbs] = await Promise.allSettled([
        printerService.getBlePrinters(),
        printerService.getUsbPrinters(),
      ]);

      if (!isMounted.current) return;

      if (bles.status === 'fulfilled') {
        setBleDevices(bles.value || []);
        setBluetoothEnabled(true);
        if (!printerService.isBleSupported()) {
          setBleError('Modul Bluetooth printer memerlukan build APK native (Standalone build). Anda dapat menggunakan opsi Printer Sistem (Wi-Fi / Simpan PDF) di bawah untuk mencetak struk.');
        }
      } else {
        const errMsg = String(bles.reason?.message || '');
        // Deteksi Bluetooth mati — termasuk error bertipe dari service
        const isBtOff =
          bles.reason instanceof BleNotEnabledError ||
          errMsg.toLowerCase().includes('disabled') ||
          errMsg.toLowerCase().includes('off') ||
          errMsg.toLowerCase().includes('not enabled') ||
          errMsg.toLowerCase().includes('bluetooth is off');

        setBleDevices([]);
        setBluetoothEnabled(false);

        if (bles.reason instanceof BlePermissionError) {
          // Izin dicabut dari Pengaturan Aplikasi selagi layar terbuka.
          setPermGranted(false);
          setBleError(null);
        } else if (isBtOff || !permGranted) {
          setBleError('BLUETOOTH_OFF');
        } else {
          setBleError('Bluetooth tidak tersedia atau gagal diakses di perangkat ini.');
        }
      }

      if (usbs.status === 'fulfilled') {
        setUsbDevices(usbs.value || []);
      } else {
        setUsbDevices([]);
      }
    } catch (e) {
      console.warn('[DeviceSettings] Scan error:', e);
    } finally {
      if (isMounted.current) setScanning(false);
    }
  };

  const handleConnect = async (type: PrinterType, device: any) => {
    if (connecting) return;
    setConnecting(true);
    try {
      const printerToConnect = {
        type,
        device_name: device.device_name,
        inner_mac_address: device.inner_mac_address,
        vendor_id: device.vendor_id,
        product_id: device.product_id,
      };
      const success = await printerService.connect(printerToConnect);
      if (success) {
        AppToast.success('Terhubung', `Berhasil terhubung ke ${device.device_name}`);
        setActivePrinter(printerToConnect);
      } else {
        AppToast.error('Gagal', 'Tidak dapat terhubung ke printer');
      }
    } catch (e) {
      AppToast.error('Gagal', 'Terjadi kesalahan saat menghubungkan');
    } finally {
      setConnecting(false);
    }
  };

  const handleDisconnect = async () => {
    await printerService.disconnect();
    setActivePrinter(null);
    AppToast.success('Terputus', 'Printer berhasil diputuskan');
  };

  const setSystemPrinter = async () => {
    await printerService.connect({ type: 'SYSTEM', device_name: 'Printer Sistem (Wi-Fi/PDF)' });
    setActivePrinter(printerService.getActivePrinter());
    AppToast.success('Disimpan', 'Aplikasi akan menggunakan printer sistem bawaan HP.');
  };

  const handleTestPrint = async () => {
    if (!activePrinter) {
      return AppToast.error('Error', 'Hubungkan printer terlebih dahulu');
    }
    if (activePrinter.type === 'SYSTEM') {
      return AppToast.info('Info', 'Test print untuk Printer Sistem dilakukan saat transaksi.');
    }
    // Ronde 3 (D-32): test print sebelumnya melewati printLock — bisa
    // bertabrakan dengan cetak struk yang sedang jalan (output tercampur).
    if (!acquirePrintLock()) return;
    try {
      await printerService.printText('TES PRINT BERHASIL!\nTB MASDAR UTAMA\n-----------------\n\n\n');
      AppToast.success('Berhasil', 'Mencetak halaman tes...');
    } catch (e) {
      AppToast.error('Gagal Cetak', 'Pastikan printer menyala dan terkoneksi.');
    } finally {
      releasePrintLock();
    }
  };

  return (
    <SafeAreaView style={styles.container}>
      {/* Header - always visible, no blank */}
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
        <Text style={styles.headerTitle}>PENGATURAN PERANGKAT</Text>
        <TouchableOpacity
          onPress={scanDevices}
          style={styles.scanBtn}
          disabled={scanning || initializing}
          hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
          accessibilityRole="button"
          accessibilityLabel="Pindai ulang perangkat printer"
        >
          <Ionicons
            name="refresh"
            size={24}
            color={scanning || initializing ? Colors.textTertiary : Colors.primaryStart}
          />
        </TouchableOpacity>
      </View>

      {/* Initializing banner - NOT blocking, just an info bar */}
      {initializing && (
        <View style={styles.initBanner}>
          <ActivityIndicator size="small" color={Colors.primaryStart} />
          <Text style={styles.initBannerText}>Menginisialisasi modul printer...</Text>
        </View>
      )}

      {/* Load error — kegagalan tak terduga saat mount; layar tetap tampil
          lengkap di bawah banner ini, tidak pernah blank tanpa penjelasan. */}
      {loadError && (
        <View style={styles.loadErrorBanner}>
          <Ionicons name="alert-circle-outline" size={18} color={Colors.error} />
          <Text style={styles.loadErrorText}>{loadError}</Text>
          <TouchableOpacity
            style={styles.loadErrorRetryBtn}
            onPress={() => requestPermissionsAndInit()}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            accessibilityRole="button"
            accessibilityLabel="Coba lagi memuat pengaturan perangkat"
          >
            <Text style={styles.loadErrorRetryBtnText}>Coba Lagi</Text>
          </TouchableOpacity>
        </View>
      )}

      {/* Permission denied warning */}
      {!permGranted && (
        <View style={styles.permWarning}>
          <Ionicons name="warning-outline" size={18} color={Colors.warning} />
          <Text style={styles.permWarningText}>
            Izin Bluetooth ditolak. Fitur pencarian printer tidak tersedia.
          </Text>
          <TouchableOpacity
            style={styles.permSettingsBtn}
            onPress={() => Linking.openSettings()}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            accessibilityRole="button"
            accessibilityLabel="Buka pengaturan aplikasi"
          >
            <Text style={styles.permSettingsBtnText}>Buka Pengaturan Aplikasi</Text>
          </TouchableOpacity>
        </View>
      )}

      {/* Main Content - always visible after header */}
      <ScrollView style={{ flex: 1 }} contentContainerStyle={styles.content}>

        {/* Active Printer Status */}
        <GlassCard padding={16} style={styles.card}>
          <View style={styles.rowBetween}>
            <Text style={styles.sectionTitle}>Status Printer Aktif</Text>
            {scanning && <ActivityIndicator size="small" color={Colors.primaryStart} />}
          </View>

          {activePrinter ? (
            <View style={styles.activeBox}>
              <View style={styles.activeIcon}>
                <Ionicons
                  name={
                    activePrinter.type === 'BLE'
                      ? 'bluetooth'
                      : activePrinter.type === 'USB'
                      ? 'hardware-chip-outline'
                      : 'print'
                  }
                  size={32}
                  color={Colors.success}
                />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.activeName} numberOfLines={1}>{activePrinter.device_name}</Text>
                <Text style={styles.activeType}>Tipe: {activePrinter.type}</Text>
              </View>
              <TouchableOpacity
                onPress={handleDisconnect}
                style={styles.disconnectBtn}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                accessibilityRole="button"
                accessibilityLabel={`Putuskan printer ${activePrinter.device_name}`}
              >
                <Text style={styles.disconnectTxt}>Putus</Text>
              </TouchableOpacity>
            </View>
          ) : (
            <View style={styles.noDeviceBox}>
              <Ionicons name="print-outline" size={28} color={Colors.textTertiary} />
              <Text style={styles.emptyText}>Belum ada printer yang terhubung.</Text>
            </View>
          )}

          <TouchableOpacity
            style={[styles.testBtn, !activePrinter && { opacity: 0.5 }]}
            onPress={handleTestPrint}
            disabled={!activePrinter}
            accessibilityRole="button"
            accessibilityLabel="Test print"
          >
            <Ionicons name="print-outline" size={16} color={Colors.textPrimary} />
            <Text style={styles.testBtnTxt}>Test Print</Text>
          </TouchableOpacity>
        </GlassCard>

        {/* System Printer Option */}
        <GlassCard padding={16} style={styles.card}>
          <Text style={styles.sectionTitle}>Printer Jaringan / PDF</Text>
          <Text style={styles.descText}>
            Gunakan opsi ini jika Anda menggunakan printer Wi-Fi (AirPrint / Cloud Print) atau ingin menyimpan invoice sebagai PDF bawaan sistem.
          </Text>
          <TouchableOpacity style={styles.connectBtn} onPress={setSystemPrinter} accessibilityRole="button" accessibilityLabel="Pilih printer sistem">
            <Ionicons name="print-outline" size={16} color={Colors.primaryStart} />
            <Text style={styles.connectBtnTxt}>Pilih Printer Sistem</Text>
          </TouchableOpacity>
        </GlassCard>

        {/* Bluetooth Printers */}
        <GlassCard padding={16} style={styles.card}>
          <View style={styles.rowBetween}>
            <Text style={styles.sectionTitle}>Printer Bluetooth (Thermal)</Text>
            <Ionicons name="bluetooth" size={20} color={Colors.info} />
          </View>
          <Text style={styles.descText}>
            Pastikan Anda sudah melakukan pairing dengan printer melalui pengaturan Bluetooth HP terlebih dahulu.
          </Text>

          {bleError === 'BLUETOOTH_OFF' ? (
            // Bluetooth mati / izin ditolak — tampilkan tombol aktifkan
            <View style={styles.bleOffBox}>
              <Ionicons name="bluetooth-outline" size={32} color={Colors.warning} />
              <Text style={styles.bleOffTitle}>Bluetooth Tidak Aktif</Text>
              <Text style={styles.bleOffDesc}>
                Hidupkan Bluetooth di HP Anda agar printer dapat terdeteksi. Pastikan juga printer sudah di-pairing melalui Pengaturan Bluetooth HP.
              </Text>
              <TouchableOpacity
                style={styles.openSettingsBtn}
                onPress={openBluetoothSettings}
                accessibilityRole="button"
                accessibilityLabel="Buka pengaturan Bluetooth"
              >
                <Ionicons name="settings-outline" size={16} color="#FFFFFF" />
                <Text style={styles.openSettingsBtnText}>Buka Pengaturan Bluetooth</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.openSettingsBtn, { backgroundColor: Colors.primaryStart, marginTop: 8 }]}
                onPress={() => {
                  // Minta ulang izin sungguhan — jangan pura-pura izin sudah ada.
                  requestPermissionsAndInit();
                }}
                accessibilityRole="button"
                accessibilityLabel="Coba scan ulang printer Bluetooth"
              >
                <Ionicons name="refresh-outline" size={16} color="#FFFFFF" />
                <Text style={styles.openSettingsBtnText}>Coba Scan Ulang</Text>
              </TouchableOpacity>
            </View>
          ) : bleError ? (
            <View style={styles.bleErrorBox}>
              <Ionicons name="bluetooth-outline" size={20} color={Colors.warning} />
              <Text style={styles.bleErrorText}>{bleError}</Text>
            </View>
          ) : scanning ? (
            <View style={styles.scanningBox}>
              <ActivityIndicator size="small" color={Colors.primaryStart} />
              <Text style={styles.scanningText}>Sedang mencari perangkat Bluetooth...</Text>
            </View>
          ) : connecting ? (
            <View style={styles.scanningBox}>
              <ActivityIndicator size="small" color={Colors.primaryStart} />
              <Text style={styles.scanningText}>Menghubungkan ke printer...</Text>
            </View>
          ) : bleDevices.length === 0 ? (
            <Text style={styles.emptyText}>
              Tidak ada perangkat Bluetooth printer terdeteksi. Pastikan printer sudah di-pairing dan dinyalakan.
            </Text>
          ) : (
            bleDevices.map((dev, i) => (
              <View key={dev?.inner_mac_address || i} style={styles.deviceRow}>
                <View style={styles.deviceInfo}>
                  <Ionicons name="bluetooth" size={16} color={Colors.info} />
                  <View style={styles.deviceText}>
                    <Text style={styles.deviceName} numberOfLines={1}>{dev?.device_name || 'Printer Bluetooth'}</Text>
                    <Text style={styles.deviceMac} numberOfLines={1}>{dev?.inner_mac_address || '-'}</Text>
                  </View>
                </View>
                <TouchableOpacity
                  style={styles.connectBtnSm}
                  onPress={() => handleConnect('BLE', dev)}
                  disabled={connecting}
                  hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                  accessibilityRole="button"
                  accessibilityLabel={`Hubungkan printer ${dev?.device_name || 'Bluetooth'}`}
                >
                  <Text style={styles.connectBtnTxtSm}>Hubungkan</Text>
                </TouchableOpacity>
              </View>
            ))
          )}
        </GlassCard>

        {/* USB Printers */}
        <GlassCard padding={16} style={styles.card}>
          <View style={styles.rowBetween}>
            <Text style={styles.sectionTitle}>Printer USB (OTG)</Text>
            <Ionicons name="hardware-chip-outline" size={20} color={Colors.textSecondary} />
          </View>

          {usbBlocked ? (
            <View style={styles.bleErrorBox}>
              <Ionicons name="information-circle-outline" size={20} color={Colors.warning} />
              <Text style={styles.bleErrorText}>
                Printer USB (OTG) tidak didukung di Android 14 ke atas pada versi aplikasi ini — library printer belum mendukungnya. Gunakan Printer Bluetooth atau Printer Sistem di atas.
              </Text>
            </View>
          ) : scanning ? (
            <View style={styles.scanningBox}>
              <ActivityIndicator size="small" color={Colors.primaryStart} />
              <Text style={styles.scanningText}>Sedang mencari perangkat USB...</Text>
            </View>
          ) : usbDevices.length === 0 ? (
            <Text style={styles.emptyText}>
              Tidak ada perangkat USB terdeteksi. Pastikan printer terhubung via OTG.
            </Text>
          ) : (
            usbDevices.map((dev, i) => (
              <View key={dev?.vendor_id || i} style={styles.deviceRow}>
                <View style={styles.deviceInfo}>
                  <Ionicons name="hardware-chip-outline" size={16} color={Colors.textSecondary} />
                  <View style={styles.deviceText}>
                    <Text style={styles.deviceName} numberOfLines={1}>{dev?.device_name || 'Printer USB'}</Text>
                    <Text style={styles.deviceMac} numberOfLines={1}>VID: {dev?.vendor_id || '-'}</Text>
                  </View>
                </View>
                <TouchableOpacity
                  style={styles.connectBtnSm}
                  onPress={() => handleConnect('USB', dev)}
                  disabled={connecting}
                  hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                  accessibilityRole="button"
                  accessibilityLabel={`Hubungkan printer ${dev?.device_name || 'USB'}`}
                >
                  <Text style={styles.connectBtnTxtSm}>Hubungkan</Text>
                </TouchableOpacity>
              </View>
            ))
          )}
        </GlassCard>

        {/* Barcode Scanner Guide */}
        <GlassCard padding={16} style={StyleSheet.flatten([styles.card, { marginBottom: Spacing['3xl'] }])}>
          <View style={styles.rowBetween}>
            <Text style={styles.sectionTitle}>Barcode Scanner</Text>
            <Ionicons name="barcode-outline" size={20} color={Colors.textSecondary} />
          </View>
          <Text style={styles.descText}>
            Scanner Barcode (Bluetooth / USB) umumnya terdeteksi sebagai Keyboard eksternal oleh HP. Anda cukup menghubungkan scanner ke HP Anda dan mengarahkannya pada kolom pencarian saat melakukan transaksi. Tidak perlu pengaturan khusus di sini.
          </Text>
        </GlassCard>

      </ScrollView>
    </SafeAreaView>
  );
};

export const DeviceSettingsScreen: React.FC = () => {
  return (
    <DeviceSettingsErrorBoundary>
      <DeviceSettingsContent />
    </DeviceSettingsErrorBoundary>
  );
};

const styles = StyleSheet.create({
  // Koordinator (26 Nov 2026): container transparan supaya background kaca app-wide (AppBackground di App.tsx) terlihat di layar ini juga.
  container: { flex: 1, backgroundColor: 'transparent' },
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
  scanBtn: { padding: 12 },
  headerTitle: {
    fontSize: FontSize.md,
    fontWeight: FontWeight.bold,
    color: Colors.textPrimary,
    letterSpacing: 0.5,
  },
  initBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: Colors.primaryStart + '12',
    paddingHorizontal: Spacing.lg,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderColor: Colors.primaryStart + '20',
  },
  initBannerText: {
    fontSize: FontSize.xs,
    color: Colors.primaryStart,
    fontWeight: FontWeight.medium,
  },
  permWarning: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: Colors.warning + '12',
    paddingHorizontal: Spacing.lg,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderColor: Colors.warning + '20',
  },
  permWarningText: {
    flex: 1,
    fontSize: FontSize.xs,
    color: Colors.warning,
    fontWeight: FontWeight.medium,
  },
  permSettingsBtn: {
    backgroundColor: Colors.warning,
    paddingHorizontal: 10,
    paddingVertical: 8,
    minHeight: 36,
    borderRadius: BorderRadius.sm,
  },
  permSettingsBtnText: {
    color: '#fff',
    fontSize: 11,
    fontWeight: 'bold',
  },
  loadErrorBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: Colors.error + '12',
    paddingHorizontal: Spacing.lg,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderColor: Colors.error + '20',
  },
  loadErrorText: {
    flex: 1,
    fontSize: FontSize.xs,
    color: Colors.error,
    fontWeight: FontWeight.medium,
  },
  loadErrorRetryBtn: {
    backgroundColor: Colors.error,
    paddingHorizontal: 10,
    paddingVertical: 8,
    minHeight: 36,
    borderRadius: BorderRadius.sm,
  },
  loadErrorRetryBtnText: {
    color: '#fff',
    fontSize: 11,
    fontWeight: 'bold',
  },
  content: { padding: Spacing.lg },
  card: { marginBottom: Spacing.lg },
  sectionTitle: {
    fontSize: FontSize.sm,
    fontWeight: FontWeight.bold,
    color: Colors.textPrimary,
    marginBottom: Spacing.xs,
  },
  descText: {
    fontSize: 11,
    color: Colors.textTertiary,
    marginBottom: Spacing.md,
    lineHeight: 16,
  },
  rowBetween: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: Spacing.sm,
  },
  noDeviceBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    padding: Spacing.md,
    backgroundColor: Colors.background,
    borderRadius: BorderRadius.md,
    marginBottom: Spacing.md,
  },
  activeBox: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: Colors.success + '15',
    borderWidth: 1,
    borderColor: Colors.success + '40',
    borderRadius: BorderRadius.md,
    padding: Spacing.md,
    marginTop: Spacing.xs,
    marginBottom: Spacing.md,
    gap: Spacing.md,
  },
  activeIcon: {},
  activeName: {
    fontSize: FontSize.md,
    fontWeight: 'bold',
    color: Colors.textPrimary,
  },
  activeType: {
    fontSize: FontSize.xs,
    color: Colors.success,
    fontWeight: 'bold',
    marginTop: 2,
  },
  disconnectBtn: {
    backgroundColor: Colors.error,
    paddingHorizontal: 12,
    paddingVertical: 8,
    minHeight: 36,
    borderRadius: BorderRadius.sm,
  },
  disconnectTxt: {
    color: '#fff',
    fontSize: 11,
    fontWeight: 'bold',
  },
  testBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: Colors.surface,
    borderWidth: 1,
    borderColor: Colors.border,
    padding: 12,
    minHeight: 48,
    borderRadius: BorderRadius.md,
  },
  testBtnTxt: {
    color: Colors.textPrimary,
    fontWeight: 'bold',
    fontSize: FontSize.sm,
  },
  emptyText: {
    fontSize: FontSize.xs,
    color: Colors.textTertiary,
    fontStyle: 'italic',
    textAlign: 'center',
    marginVertical: Spacing.md,
    lineHeight: 18,
  },
  bleErrorBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    backgroundColor: Colors.warning + '12',
    borderRadius: BorderRadius.md,
    padding: Spacing.md,
    marginVertical: Spacing.sm,
  },
  bleErrorText: {
    flex: 1,
    fontSize: FontSize.xs,
    color: Colors.warning,
    lineHeight: 17,
  },
  // Bluetooth OFF state
  bleOffBox: {
    alignItems: 'center',
    backgroundColor: Colors.warning + '08',
    borderRadius: BorderRadius.md,
    padding: Spacing.xl,
    marginVertical: Spacing.sm,
    gap: Spacing.sm,
    borderWidth: 1,
    borderColor: Colors.warning + '30',
  },
  bleOffTitle: {
    fontSize: FontSize.md,
    fontWeight: FontWeight.bold,
    color: Colors.textPrimary,
    marginTop: 4,
  },
  bleOffDesc: {
    fontSize: FontSize.xs,
    color: Colors.textSecondary,
    textAlign: 'center',
    lineHeight: 17,
  },
  openSettingsBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: Colors.warning,
    paddingHorizontal: Spacing.lg,
    paddingVertical: 12,
    minHeight: 48,
    borderRadius: BorderRadius.md,
    marginTop: Spacing.sm,
  },
  openSettingsBtnText: {
    color: '#FFFFFF',
    fontWeight: FontWeight.bold,
    fontSize: FontSize.sm,
  },
  scanningBox: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: Spacing.xl,
  },
  scanningText: {
    fontSize: FontSize.xs,
    color: Colors.textTertiary,
    fontStyle: 'italic',
  },
  deviceRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: Spacing.sm,
    borderBottomWidth: 1,
    borderColor: Colors.border,
  },
  deviceInfo: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flex: 1,
  },
  // UI-132 (kat. B): wadah teks perangkat harus flex — nama printer
  // panjang dulu mendesak tombol "Hubungkan" keluar layar.
  deviceText: {
    flex: 1,
  },
  deviceName: {
    fontSize: FontSize.sm,
    fontWeight: 'bold',
    color: Colors.textPrimary,
  },
  deviceMac: {
    fontSize: 10,
    color: Colors.textTertiary,
    marginTop: 2,
  },
  connectBtnSm: {
    backgroundColor: Colors.primaryStart,
    paddingHorizontal: 12,
    paddingVertical: 8,
    minHeight: 36,
    borderRadius: BorderRadius.sm,
  },
  connectBtnTxtSm: {
    color: '#fff',
    fontSize: 10,
    fontWeight: 'bold',
  },
  connectBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: Colors.surface,
    borderWidth: 1,
    borderColor: Colors.primaryStart,
    padding: 12,
    minHeight: 48,
    borderRadius: BorderRadius.md,
    alignSelf: 'stretch',
  },
  connectBtnTxt: {
    color: Colors.primaryStart,
    fontWeight: 'bold',
    fontSize: FontSize.sm,
  },
});

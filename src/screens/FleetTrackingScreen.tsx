/**
 * FleetTrackingScreen — Tracking Armada Real-Time
 * Menampilkan peta, daftar armada terdaftar, sopir, dan status lokasi.
 * Background location berjalan otomatis saat screen aktif.
 */
import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  ActivityIndicator,
  Alert,
  FlatList,
  Modal,
  TextInput,
  RefreshControl,
  Animated,
  Dimensions,
  Linking,
  KeyboardAvoidingView,
  Platform,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useNavigation } from '@react-navigation/native';
import { WebView } from 'react-native-webview';
import * as Location from 'expo-location';
import * as TaskManager from 'expo-task-manager';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Colors, Spacing, FontSize, FontWeight, BorderRadius, Shadow } from '../constants/theme';
import { GlassCard } from '../components/ui';
import api from '../services/api';
import { AppToast } from '../utils/toast';
import { buildMapHtml } from '../utils/fleetMapHtml';
import { formatDate, formatDateTime } from '../utils/formatters';
import { useAuthStore } from '../stores/auth.store';
// Ronde 3 (S-L02): nama task dipakai juga util logout — satu sumber.
import { BACKGROUND_FLEET_LOCATION_TASK } from '../utils/fleetTracking';

const { width: SCREEN_WIDTH } = Dimensions.get('window');

try {
  if (TaskManager && typeof TaskManager.defineTask === 'function') {
    TaskManager.defineTask(BACKGROUND_FLEET_LOCATION_TASK, async ({ data, error }: any) => {
      if (error) {
        console.warn('[BACKGROUND_LOCATION] Task error:', error);
        return;
      }
      if (data) {
        const { locations } = data;
        if (locations && locations.length > 0) {
          const loc = locations[locations.length - 1];
          const { latitude, longitude, accuracy } = loc.coords;

          try {
            const vehicleId = await AsyncStorage.getItem('active_tracking_vehicle_id');
            if (vehicleId) {
              await api.post('/api/fleet/location', {
                vehicleId,
                latitude,
                longitude,
                accuracy,
                timestamp: new Date().toISOString(),
              });
            }
          } catch (err) {
            console.warn('[BACKGROUND_LOCATION] Gagal sinkronisasi lokasi background:', err);
          }
        }
      }
    });
  }
} catch (err) {
  console.warn('[BACKGROUND_LOCATION] TaskManager.defineTask skipped (native binary needs rebuild):', err);
}

interface FleetVehicle {
  id: string;
  plateNumber: string;
  vehicleType: string;
  brand?: string;
  year?: number;
  driverName: string;
  driverPhone?: string;
  driverUserId?: string | null; // Akun sopir utama (ditugaskan dari web)
  coDriverUserId?: string | null; // Akun sopir pendamping (ditugaskan dari web)
  status: 'ACTIVE' | 'IDLE' | 'MAINTENANCE' | 'OFF';
  lastLocation?: {
    latitude: number;
    longitude: number;
    address?: string;
    updatedAt: string;
  };
  registeredAt: string;
}

interface LocationUpdate {
  vehicleId: string;
  latitude: number;
  longitude: number;
  accuracy?: number;
  timestamp: string;
}

const STATUS_CONFIG: Record<string, { label: string; color: string; bg: string; icon: string }> = {
  ACTIVE: { label: 'Aktif', color: '#059669', bg: 'rgba(5,150,105,0.12)', icon: 'radio-button-on' },
  IDLE: { label: 'Standby', color: '#D97706', bg: 'rgba(217,119,6,0.12)', icon: 'pause-circle' },
  MAINTENANCE: { label: 'Servis', color: '#2563EB', bg: 'rgba(37,99,235,0.12)', icon: 'construct' },
  OFF: { label: 'Nonaktif', color: '#6B7280', bg: 'rgba(107,114,128,0.12)', icon: 'power' },
};

// Ronde 3 (D-26): status tak dikenal JANGAN crash (cfg undefined) —
// tampilkan status aslinya dengan warna netral.
const FALLBACK_STATUS_CONFIG = { label: 'Tidak Diketahui', color: '#6B7280', bg: 'rgba(107,114,128,0.12)', icon: 'help-circle' };
const getStatusConfig = (status: string) =>
  STATUS_CONFIG[status] || { ...FALLBACK_STATUS_CONFIG, label: status ? `Status: ${status}` : 'Tidak Diketahui' };

const VEHICLE_TYPE_ICONS: Record<string, string> = {
  TRUCK: 'bus-outline',
  PICKUP: 'car-outline',
  MOTOR: 'bicycle-outline',
  VAN: 'car-sport-outline',
  OTHER: 'car-outline',
};


const VehicleFormModal: React.FC<{
  visible: boolean;
  vehicle?: FleetVehicle | null;
  onClose: () => void;
  onSave: (data: any) => void;
  saving: boolean;
}> = ({ visible, vehicle, onClose, onSave, saving }) => {
  const [plateNumber, setPlateNumber] = useState('');
  const [vehicleType, setVehicleType] = useState('PICKUP');
  const [brand, setBrand] = useState('');
  const [year, setYear] = useState('');
  const [driverName, setDriverName] = useState('');
  const [driverPhone, setDriverPhone] = useState('');
  const [status, setStatus] = useState<string>('ACTIVE');
  // UI-143 (kat. C): error validasi dulu hanya lewat toast (jauh dari
  // field). Sekarang tampil juga tepat di bawah field yang salah.
  const [plateError, setPlateError] = useState('');
  const [driverError, setDriverError] = useState('');

  const TYPES = ['TRUCK', 'PICKUP', 'MOTOR', 'VAN', 'OTHER'];
  const STATUSES = ['ACTIVE', 'IDLE', 'MAINTENANCE', 'OFF'];

  useEffect(() => {
    if (vehicle) {
      setPlateNumber(vehicle.plateNumber || '');
      setVehicleType(vehicle.vehicleType || 'PICKUP');
      setBrand(vehicle.brand || '');
      setYear(vehicle.year ? String(vehicle.year) : '');
      setDriverName(vehicle.driverName || '');
      setDriverPhone(vehicle.driverPhone || '');
      setStatus(vehicle.status || 'ACTIVE');
    } else {
      setPlateNumber('');
      setVehicleType('PICKUP');
      setBrand('');
      setYear('');
      setDriverName('');
      setDriverPhone('');
      setStatus('ACTIVE');
    }
    setPlateError('');
    setDriverError('');
  }, [vehicle, visible]);

  const handleSubmit = () => {
    let valid = true;
    if (!plateNumber.trim()) {
      setPlateError('Nomor plat wajib diisi.');
      valid = false;
    } else {
      setPlateError('');
    }
    if (!driverName.trim()) {
      setDriverError('Nama sopir wajib diisi.');
      valid = false;
    } else {
      setDriverError('');
    }
    if (!valid) {
      AppToast.error('Peringatan', 'Lengkapi field yang wajib diisi.');
      return;
    }
    onSave({
      plateNumber: plateNumber.trim().toUpperCase(),
      vehicleType,
      brand: brand.trim() || undefined,
      year: year ? parseInt(year) : undefined,
      driverName: driverName.trim(),
      driverPhone: driverPhone.trim() || undefined,
      status,
    });
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={fmStyles.overlay}>
        <View style={fmStyles.sheet}>
          <View style={fmStyles.sheetHandle} />
          <View style={fmStyles.sheetHeader}>
            <Text style={fmStyles.sheetTitle}>{vehicle ? 'Edit Armada' : 'Tambah Armada Baru'}</Text>
            <TouchableOpacity
              onPress={onClose}
              hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
              accessibilityRole="button"
              accessibilityLabel="Tutup formulir armada"
            >
              <Ionicons name="close" size={24} color={Colors.textSecondary} />
            </TouchableOpacity>
          </View>

          {/* UI-142 (kat. B): KeyboardAvoidingView — keyboard tidak lagi
              menutupi input bawah & tombol Simpan di form armada. */}
          <KeyboardAvoidingView
            style={{ flex: 1 }}
            behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          >
          <ScrollView
            style={fmStyles.form}
            contentContainerStyle={{ flexGrow: 1, paddingBottom: 24 }}
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
          >
            {/* Plate Number */}
            <Text style={fmStyles.label}>Nomor Plat *</Text>
            <TextInput
              style={[fmStyles.input, !!plateError && fmStyles.inputError]}
              value={plateNumber}
              onChangeText={(v) => { setPlateNumber(v); if (plateError) setPlateError(''); }}
              placeholder="Contoh: DD 1234 AB"
              placeholderTextColor={Colors.textMuted}
              autoCapitalize="characters"
              autoCorrect={false}
              returnKeyType="next"
              accessibilityLabel="Nomor plat kendaraan"
            />
            {!!plateError && <Text style={fmStyles.fieldError}>{plateError}</Text>}

            {/* Vehicle Type */}
            <Text style={fmStyles.label}>Jenis Kendaraan</Text>
            <View style={fmStyles.chipRow}>
              {TYPES.map((t) => (
                <TouchableOpacity
                  key={t}
                  style={[fmStyles.chip, vehicleType === t && fmStyles.chipActive]}
                  onPress={() => setVehicleType(t)}
                  accessibilityRole="button"
                  accessibilityState={{ selected: vehicleType === t }}
                  accessibilityLabel={`Jenis kendaraan ${t}`}
                >
                  <Text style={[fmStyles.chipText, vehicleType === t && fmStyles.chipTextActive]}>{t}</Text>
                </TouchableOpacity>
              ))}
            </View>

            {/* Brand & Year */}
            <View style={fmStyles.row2}>
              <View style={{ flex: 2 }}>
                <Text style={fmStyles.label}>Merek</Text>
                <TextInput
                  style={fmStyles.input}
                  value={brand}
                  onChangeText={setBrand}
                  placeholder="Mitsubishi, Isuzu..."
                  placeholderTextColor={Colors.textMuted}
                  autoCapitalize="none"
                  autoCorrect={false}
                  returnKeyType="next"
                  accessibilityLabel="Merek kendaraan"
                />
              </View>
              <View style={{ flex: 1, marginLeft: 8 }}>
                <Text style={fmStyles.label}>Tahun</Text>
                <TextInput
                  style={fmStyles.input}
                  value={year}
                  onChangeText={setYear}
                  placeholder="2022"
                  placeholderTextColor={Colors.textMuted}
                  keyboardType="numeric"
                  maxLength={4}
                  returnKeyType="next"
                  accessibilityLabel="Tahun kendaraan"
                />
              </View>
            </View>

            {/* Driver Name */}
            <Text style={fmStyles.label}>Nama Sopir *</Text>
            <TextInput
              style={[fmStyles.input, !!driverError && fmStyles.inputError]}
              value={driverName}
              onChangeText={(v) => { setDriverName(v); if (driverError) setDriverError(''); }}
              placeholder="Nama lengkap sopir"
              placeholderTextColor={Colors.textMuted}
              autoCapitalize="words"
              autoCorrect={false}
              returnKeyType="next"
              accessibilityLabel="Nama sopir"
            />
            {!!driverError && <Text style={fmStyles.fieldError}>{driverError}</Text>}

            {/* Driver Phone */}
            <Text style={fmStyles.label}>No. HP Sopir</Text>
            <TextInput
              style={fmStyles.input}
              value={driverPhone}
              onChangeText={setDriverPhone}
              placeholder="08xx-xxxx-xxxx"
              placeholderTextColor={Colors.textMuted}
              keyboardType="phone-pad"
              returnKeyType="done"
              accessibilityLabel="Nomor HP sopir"
            />

            {/* Status */}
            <Text style={fmStyles.label}>Status</Text>
            <View style={fmStyles.chipRow}>
              {STATUSES.map((s) => {
                const cfg = getStatusConfig(s);
                return (
                  <TouchableOpacity
                    key={s}
                    style={[
                      fmStyles.chip,
                      status === s && { backgroundColor: cfg.color + '20', borderColor: cfg.color },
                    ]}
                    onPress={() => setStatus(s)}
                    accessibilityRole="button"
                    accessibilityState={{ selected: status === s }}
                    accessibilityLabel={`Status armada ${cfg.label}`}
                  >
                    <Text style={[fmStyles.chipText, status === s && { color: cfg.color }]}>
                      {cfg.label}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>

            {/* Submit */}
            <TouchableOpacity
              style={[fmStyles.saveBtn, saving && { opacity: 0.6 }]}
              onPress={handleSubmit}
              disabled={saving}
              accessibilityRole="button"
              accessibilityLabel={vehicle ? 'Simpan perubahan armada' : 'Tambahkan armada'}
            >
              {saving ? (
                <ActivityIndicator size="small" color="#fff" />
              ) : (
                <Text style={fmStyles.saveBtnText}>{vehicle ? 'Simpan Perubahan' : 'Tambahkan Armada'}</Text>
              )}
            </TouchableOpacity>

            <View style={{ height: 40 }} />
          </ScrollView>
          </KeyboardAvoidingView>
        </View>
      </View>
    </Modal>
  );
};

export const FleetTrackingScreen: React.FC = () => {
  const navigation = useNavigation<any>();
  const { user } = useAuthStore();
  // WS-1 (25 Nov 2026): tambah/edit/hapus kendaraan = SUPER_ADMIN saja.
  // ADMIN boleh lihat semua armada, KASIR hanya kendaraannya sendiri
  // (filter server, pentest fix M21) — keduanya tidak boleh menambah,
  // mengubah, atau menghapus armada.
  const isSuperAdmin = user?.role === 'SUPER_ADMIN';
  const isKasir = user?.role === 'KASIR';

  const [vehicles, setVehicles] = useState<FleetVehicle[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string>('');
  const [refreshing, setRefreshing] = useState(false);
  const [selectedVehicle, setSelectedVehicle] = useState<FleetVehicle | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [editingVehicle, setEditingVehicle] = useState<FleetVehicle | null>(null);
  const [saving, setSaving] = useState(false);
  const [activeTab, setActiveTab] = useState<'map' | 'list'>('map');
  // UI-144 (kat. D): peta WebView dulu gagal diam — peta kosong tanpa
  // penjelasan saat tile/script gagal dimuat. Sekarang ada banner error +
  // tombol muat ulang peta.
  const [mapError, setMapError] = useState(false);
  const [webViewKey, setWebViewKey] = useState(0);

  // Location tracking state
  const [locationPermission, setLocationPermission] = useState<'granted' | 'denied' | 'pending'>('pending');
  const [myLocation, setMyLocation] = useState<{ latitude: number; longitude: number } | null>(null);
  const [trackingVehicleId, setTrackingVehicleId] = useState<string | null>(null);
  const locationWatchRef = useRef<Location.LocationSubscription | null>(null);

  const webViewRef = useRef<any>(null);
  const pulseAnim = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    if (trackingVehicleId) {
      Animated.loop(
        Animated.sequence([
          Animated.timing(pulseAnim, { toValue: 1.3, duration: 600, useNativeDriver: true }),
          Animated.timing(pulseAnim, { toValue: 1, duration: 600, useNativeDriver: true }),
        ])
      ).start();
    } else {
      pulseAnim.setValue(1);
    }
  }, [trackingVehicleId]);

  useEffect(() => {
    checkAndResumeTracking();
    requestLocationPermission();
    return () => {
      // Jangan matikan background task saat pindah screen, hanya bersihkan listener lokal
      if (locationWatchRef.current) {
        locationWatchRef.current.remove();
        locationWatchRef.current = null;
      }
    };
  }, []);

  const checkAndResumeTracking = async () => {
    try {
      const savedVehicleId = await AsyncStorage.getItem('active_tracking_vehicle_id');
      if (!savedVehicleId) return;
      // Ronde 3 (D-27): dulu ID tersimpan langsung dianggap tracking aktif
      // — padahal OS bisa mematikan task background (restart HP / hemat
      // baterai) sehingga badge LIVE menyala tapi lokasi tidak terunggah.
      // Verifikasi task masih terdaftar; bila tidak, bersihkan kunci dan
      // jangan tampilkan LIVE.
      const isRegistered = await TaskManager.isTaskRegisteredAsync(BACKGROUND_FLEET_LOCATION_TASK);
      if (!isRegistered) {
        await AsyncStorage.removeItem('active_tracking_vehicle_id').catch(() => {});
        return;
      }
      setTrackingVehicleId(savedVehicleId);
      const fgOk = await startForegroundWatch(savedVehicleId);
      if (!fgOk) {
        // Watch foreground gagal tapi background masih jalan — badge tetap
        // benar (background mengunggah), hanya peta live yang tidak update.
        console.warn('[FleetTracking] Resume: watch foreground gagal, background tetap aktif.');
      }
    } catch (e) {
      console.warn('[FleetTracking] Resume tracking error:', e);
    }
  };

  const requestLocationPermission = async () => {
    try {
      // 1. Minta izin akses lokasi foreground terlebih dahulu
      const { status: fgStatus } = await Location.requestForegroundPermissionsAsync();
      if (fgStatus !== 'granted') {
        setLocationPermission('denied');
        Alert.alert(
          'Izin Lokasi Diperlukan',
          'Aplikasi membutuhkan izin akses GPS untuk menampilkan posisi armada pengiriman secara akurat pada peta.',
          [{ text: 'Mengerti' }]
        );
        return;
      }

      // 2. Minta izin akses lokasi latar belakang (Background)
      const { status: bgStatus } = await Location.requestBackgroundPermissionsAsync();
      if (bgStatus !== 'granted') {
        Alert.alert(
          'Izin Lokasi Latar Belakang (Otomatis)',
          'Untuk menghubungkan lokasi otomatis ketika aplikasi ditutup atau di latar belakang, mohon pilih opsi "Izinkan Sepanjang Waktu" (Allow all the time) di pengaturan HP Anda.',
          [
            { text: 'Nanti Saja', style: 'cancel' },
            // WS-4 (27 Nov 2026): dulu onPress ini memanggil
            // Location.getForegroundPermissionsAsync() — itu hanya MEMBACA
            // status izin, TIDAK membuka pengaturan, jadi tombol
            // "Buka Pengaturan" tidak melakukan apa-apa. Yang benar:
            // Linking.openSettings() membuka Pengaturan Aplikasi.
            { text: 'Buka Pengaturan', onPress: () => Linking.openSettings() },
          ]
        );
      }

      setLocationPermission('granted');
      fetchCurrentLocation();
    } catch (e) {
      console.warn('[FleetTracking] Location permission error:', e);
      setLocationPermission('denied');
    }
  };

  const fetchCurrentLocation = async () => {
    try {
      const loc = await Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.Balanced,
      });
      setMyLocation({ latitude: loc.coords.latitude, longitude: loc.coords.longitude });
    } catch (e) {
      console.warn('[FleetTracking] Get current location failed:', e);
    }
  };

  const loadVehicles = useCallback(async () => {
    try {
      const res = await api.get('/api/fleet/vehicles');
      if (res.data?.success && res.data?.data) {
        setVehicles(res.data.data);
        setLoadError('');
      } else if (res.data?.data?.vehicles) {
        setVehicles(res.data.data.vehicles);
        setLoadError('');
      } else {
        // Respons tidak sesuai harapan: daftar dikosongkan, jangan tampilkan data contoh.
        setVehicles([]);
        setLoadError('Gagal memuat data armada. Periksa koneksi/server.');
      }
    } catch (e: any) {
      console.warn('[FleetTracking] Load vehicles error:', e?.message);
      // JANGAN pakai data contoh saat API gagal — daftar dibiarkan kosong + tampilkan error.
      setVehicles([]);
      setLoadError('Gagal memuat data armada. Periksa koneksi/server.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    loadVehicles();
  }, []);

  const onRefresh = () => {
    setRefreshing(true);
    loadVehicles();
  };

  const startTracking = async (vehicleId: string) => {
    if (locationPermission !== 'granted') {
      await requestLocationPermission();
      return;
    }

    // 1. Simpan ID armada ke AsyncStorage (dibaca task background).
    await AsyncStorage.setItem('active_tracking_vehicle_id', vehicleId);

    let bgOk = false;
    try {
      // 2. Daftarkan background location updates agar tetap aktif saat aplikasi di-close
      const isRegistered = await TaskManager.isTaskRegisteredAsync(BACKGROUND_FLEET_LOCATION_TASK);
      if (!isRegistered) {
        await Location.startLocationUpdatesAsync(BACKGROUND_FLEET_LOCATION_TASK, {
          accuracy: Location.Accuracy.High,
          timeInterval: 15000,
          distanceInterval: 30,
          foregroundService: {
            notificationTitle: 'Tracking Armada TB Masdar Utama',
            notificationBody: 'GPS armada aktif mengirim lokasi di latar belakang',
            notificationColor: '#2563EB',
          },
        });
      }
      bgOk = true;
    } catch (err: any) {
      console.warn('[FleetTracking] Start tracking background error:', err);
    }

    // 3. Jalankan foreground watcher untuk sinkronisasi peta live.
    // Ronde 3 (D-23/D-24): watcher mengembalikan sukses/gagal — toast
    // dan badge LIVE hanya muncul bila minimal satu jalur benar-benar
    // jalan. Sebelumnya toast "Tracking Aktif" muncul walau keduanya gagal.
    const fgOk = await startForegroundWatch(vehicleId);
    if (!bgOk && !fgOk) {
      await AsyncStorage.removeItem('active_tracking_vehicle_id');
      AppToast.error('Gagal', 'GPS tidak bisa diaktifkan. Periksa izin lokasi & GPS HP, lalu coba lagi.');
      return;
    }
    setTrackingVehicleId(vehicleId);
    if (bgOk) {
      AppToast.success('Tracking Aktif', 'Lokasi armada berjalan di latar belakang otomatis meski aplikasi ditutup.');
    } else {
      AppToast.info('Tracking Aktif', 'Lokasi armada aktif sinkronisasi saat aplikasi dibuka.');
    }
  };

  const startForegroundWatch = async (vehicleId: string): Promise<boolean> => {
    if (locationWatchRef.current) {
      locationWatchRef.current.remove();
    }
    try {
      locationWatchRef.current = await Location.watchPositionAsync(
        {
          accuracy: Location.Accuracy.High,
          timeInterval: 15000,
          distanceInterval: 30,
        },
        async (location) => {
          const { latitude, longitude, accuracy } = location.coords;
          setMyLocation({ latitude, longitude });

          // Update marker di peta WebView
          if (webViewRef.current) {
            webViewRef.current.injectJavaScript(
              `window.updateVehicleLocation && window.updateVehicleLocation('${vehicleId}', ${latitude}, ${longitude}); true;`
            );
          }

          // Kirim ke backend API
          try {
            await api.post('/api/fleet/location', {
              vehicleId,
              latitude,
              longitude,
              accuracy,
              timestamp: new Date().toISOString(),
            });
          } catch (e) {
            console.warn('[FleetTracking] Send location error:', e);
          }
        }
      );
      return true;
    } catch (e) {
      console.warn('[FleetTracking] watchPositionAsync error:', e);
      return false;
    }
  };

  const stopTracking = async () => {
    // Ronde 3 (D-22): "Stop GPS" tidak boleh berbohong. Bila stop
    // background gagal, kunci tersimpan TETAP dihapus (supaya tracking
    // tidak bangkit saat buka ulang) TAPI status tracking dipertahankan
    // dan pengguna diberi tahu — sebelumnya catch tetap mematikan badge
    // sementara ID tersimpan dan tracking bangkit lagi saat dibuka.
    let stopError: unknown = null;
    try {
      if (locationWatchRef.current) {
        locationWatchRef.current.remove();
        locationWatchRef.current = null;
      }
      const isRegistered = await TaskManager.isTaskRegisteredAsync(BACKGROUND_FLEET_LOCATION_TASK);
      if (isRegistered) {
        await Location.stopLocationUpdatesAsync(BACKGROUND_FLEET_LOCATION_TASK);
      }
    } catch (e) {
      stopError = e;
      console.warn('[FleetTracking] Stop tracking error:', e);
    }
    try {
      await AsyncStorage.removeItem('active_tracking_vehicle_id');
    } catch (e) {
      stopError = stopError ?? e;
      console.warn('[FleetTracking] Gagal hapus kunci tracking:', e);
    }
    if (stopError) {
      AppToast.error('Gagal', 'Tracking gagal dimatikan sepenuhnya. Coba lagi — bila tetap gagal, restart aplikasi.');
      return;
    }
    setTrackingVehicleId(null);
    AppToast.info('Tracking Berhenti', 'Sinkronisasi lokasi armada telah dinonaktifkan.');
  };

  // WS-1 (25 Nov 2026): popup panduan pertama kali untuk sopir yang
  // ditugaskan. Muncul sekali per kendaraan + per akun (disimpan di
  // AsyncStorage); penugasan baru = kendaraan baru = popup muncul lagi.
  // Tombol "Mulai GPS" langsung memulai tracking kendaraan itu.
  const guideShowingRef = useRef(false);
  useEffect(() => {
    if (loading || loadError || !user || guideShowingRef.current) return;
    const assigned = vehicles.find(
      (v) => v.driverUserId === user.id || v.coDriverUserId === user.id
    );
    if (!assigned) return;
    const showGuide = async () => {
      const key = `fleet_gps_guide_seen_${user.id}_${assigned.id}`;
      let seen: string | null = null;
      try {
        seen = await AsyncStorage.getItem(key);
      } catch {}
      if (seen || guideShowingRef.current) return;
      guideShowingRef.current = true;
      // Tandai sudah tampil SEBELUM Alert dibuka, supaya popup tidak
      // muncul berulang kalau user menutupnya lewat tombol kembali.
      try {
        await AsyncStorage.setItem(key, '1');
      } catch {}
      Alert.alert(
        'Kamu Ditugaskan ke Kendaraan Ini',
        `Kamu ditugaskan ke kendaraan ${assigned.plateNumber} — aktifkan GPS untuk mulai tracking.`,
        [
          { text: 'Nanti', style: 'cancel' },
          {
            text: 'Mulai GPS',
            onPress: () => {
              setSelectedVehicle(assigned);
              setActiveTab('list');
              startTracking(assigned.id);
            },
          },
        ]
      );
    };
    showGuide();
  }, [vehicles, user, loading, loadError]);

  // WS-1 (25 Nov 2026): hentikan sesi tracking lama kalau akun yang login
  // sekarang BUKAN sopir yang ditugaskan ke kendaraan itu — mis. HP dipakai
  // akun lain, atau ADMIN yang dulu sempat memulai GPS sebelum aturan ini
  // berlaku. Tanpa ini, tracking lama dari AsyncStorage akan jalan terus
  // meski tombol "Mulai GPS" sudah tidak tampil untuk akun tersebut.
  useEffect(() => {
    if (loading || loadError || !trackingVehicleId || !user) return;
    const tracked = vehicles.find((v) => v.id === trackingVehicleId);
    const stillAssigned =
      !!tracked &&
      (tracked.driverUserId === user.id || tracked.coDriverUserId === user.id);
    if (!stillAssigned) {
      stopTracking();
    }
    // stopTracking sengaja tidak dimasukkan ke deps: identitasnya berubah
    // tiap render dan effect ini hanya perlu jalan saat daftar/akun berubah.
  }, [vehicles, trackingVehicleId, user, loading, loadError]);

  const handleSaveVehicle = async (data: any) => {
    // Ronde 3 (M-12): guard di fungsi, bukan hanya prop disabled —
    // dua ketukan cepat sebelum re-render tidak boleh menjalankan
    // handler 2x (bisa bikin data master ganda).
    if (saving) return;
    setSaving(true);
    try {
      if (editingVehicle) {
        const res = await api.put(`/api/fleet/vehicles/${editingVehicle.id}`, data);
        if (res.data?.success) {
          AppToast.success('Sukses', 'Data armada berhasil diperbarui!');
          setShowForm(false);
          setEditingVehicle(null);
          loadVehicles();
        } else {
          AppToast.error('Gagal', res.data?.error || 'Gagal memperbarui data armada.');
        }
      } else {
        const res = await api.post('/api/fleet/vehicles', data);
        if (res.data?.success) {
          AppToast.success('Sukses', 'Armada berhasil ditambahkan!');
          setShowForm(false);
          loadVehicles();
        } else {
          AppToast.error('Gagal', res.data?.error || 'Gagal menambahkan armada.');
        }
      }
    } catch (e: any) {
      AppToast.error('Error', 'Terjadi kesalahan sistem. Pastikan server mendukung endpoint /api/fleet/vehicles');
      console.warn('[FleetTracking] Save vehicle error:', e?.message);
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteVehicle = (vehicle: FleetVehicle) => {
    Alert.alert(
      'Konfirmasi Hapus',
      `Hapus armada "${vehicle.plateNumber}" dari daftar?`,
      [
        { text: 'Batal', style: 'cancel' },
        {
          text: 'Hapus',
          style: 'destructive',
          onPress: async () => {
            try {
              const res = await api.delete(`/api/fleet/vehicles/${vehicle.id}`);
              if (res.data?.success) {
                AppToast.success('Dihapus', 'Armada berhasil dihapus.');
                loadVehicles();
              } else {
                AppToast.error('Gagal', 'Gagal menghapus armada.');
              }
            } catch (e) {
              AppToast.error('Error', 'Terjadi kesalahan sistem.');
            }
          },
        },
      ]
    );
  };

  const stats = {
    total: vehicles.length,
    active: vehicles.filter((v) => v.status === 'ACTIVE').length,
    idle: vehicles.filter((v) => v.status === 'IDLE').length,
    maintenance: vehicles.filter((v) => v.status === 'MAINTENANCE').length,
  };

  // Ronde 3 (D-21): HTML peta HANYA dibuat ulang bila daftar kendaraan
  // berubah. Sebelumnya dibuat ulang tiap render — lokasi saya berubah
  // tiap 15 detik, WebView `source` ikut berubah dan peta me-reload
  // penuh (zoom/popup reset). Lokasi saya dikirim via injectJavaScript.
  // myLocation sengaja TIDAK masuk dep: lokasi saya dikirim ke peta via
  // injectJavaScript, bukan lewat HTML baru.
  const mapHtml = useMemo(
    () => buildMapHtml(vehicles, myLocation?.latitude, myLocation?.longitude),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [vehicles],
  );

  if (loading) {
    return (
      <SafeAreaView style={styles.container}>
        <View style={styles.header}>
          <TouchableOpacity
            onPress={() => navigation.goBack()}
            style={{ padding: 12 }}
            hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
            accessibilityRole="button"
            accessibilityLabel="Kembali"
          >
            <Ionicons name="arrow-back" size={24} color={Colors.textPrimary} />
          </TouchableOpacity>
          <Text style={styles.headerTitle}>TRACKING ARMADA</Text>
          <View style={{ width: 32 }} />
        </View>
        <View style={styles.loadingContainer}>
          <Ionicons name="car-outline" size={48} color={Colors.primaryStart + '50'} />
          <ActivityIndicator size="large" color={Colors.primaryStart} style={{ marginTop: 16 }} />
          <Text style={styles.loadingText}>Memuat data armada...</Text>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.container}>
      {/* Header */}
      <View style={styles.header}>
        <TouchableOpacity
          onPress={() => navigation.goBack()}
          style={{ padding: 12 }}
          hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
          accessibilityRole="button"
          accessibilityLabel="Kembali"
        >
          <Ionicons name="arrow-back" size={24} color={Colors.textPrimary} />
        </TouchableOpacity>
        <View style={{ flex: 1, marginLeft: 8 }}>
          <Text style={styles.headerTitle}>TRACKING ARMADA</Text>
          {trackingVehicleId && (
            <View style={styles.liveIndicator}>
              <Animated.View style={[styles.liveDot, { transform: [{ scale: pulseAnim }] }]} />
              <Text style={styles.liveText}>LIVE GPS AKTIF</Text>
            </View>
          )}
        </View>
        <View style={{ flexDirection: 'row', gap: 8 }}>
          {trackingVehicleId && (
            <TouchableOpacity
              onPress={stopTracking}
              style={styles.stopTrackingBtn}
              hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
              accessibilityRole="button"
              accessibilityLabel="Berhenti tracking GPS"
            >
              <Ionicons name="stop-circle-outline" size={18} color={Colors.error} />
            </TouchableOpacity>
          )}
          {isSuperAdmin && (
            <TouchableOpacity
              onPress={() => { setEditingVehicle(null); setShowForm(true); }}
              style={styles.addBtn}
              hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
              accessibilityRole="button"
              accessibilityLabel="Tambah armada baru"
            >
              <Ionicons name="add" size={22} color="#fff" />
            </TouchableOpacity>
          )}
        </View>
      </View>

      {/* Location permission warning */}
      {locationPermission === 'denied' && (
        <TouchableOpacity style={styles.permBanner} onPress={requestLocationPermission}>
          <Ionicons name="location-outline" size={16} color={Colors.warning} />
          <Text style={styles.permBannerText}>Izin lokasi diperlukan — Ketuk untuk mengizinkan</Text>
          <Ionicons name="chevron-forward" size={14} color={Colors.warning} />
        </TouchableOpacity>
      )}

      {/* Stats Row */}
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.statsScroll}>
        <View style={styles.statsRow}>
          <View style={styles.statChip}>
            <Text style={[styles.statNum, { color: Colors.primaryStart }]}>{stats.total}</Text>
            <Text style={styles.statLabel}>Total</Text>
          </View>
          <View style={styles.statChip}>
            <Text style={[styles.statNum, { color: Colors.success }]}>{stats.active}</Text>
            <Text style={styles.statLabel}>Aktif</Text>
          </View>
          <View style={styles.statChip}>
            <Text style={[styles.statNum, { color: Colors.warning }]}>{stats.idle}</Text>
            <Text style={styles.statLabel}>Standby</Text>
          </View>
          <View style={styles.statChip}>
            <Text style={[styles.statNum, { color: Colors.info }]}>{stats.maintenance}</Text>
            <Text style={styles.statLabel}>Servis</Text>
          </View>
        </View>
      </ScrollView>

      {/* Tab Switcher */}
      <View style={styles.tabBar}>
        <TouchableOpacity
          style={[styles.tab, activeTab === 'map' && styles.tabActive]}
          onPress={() => setActiveTab('map')}
          accessibilityRole="tab"
          accessibilityState={{ selected: activeTab === 'map' }}
          accessibilityLabel="Tab peta armada"
        >
          <Ionicons name="map-outline" size={16} color={activeTab === 'map' ? Colors.primaryStart : Colors.textTertiary} />
          <Text style={[styles.tabText, activeTab === 'map' && styles.tabTextActive]}>Peta</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.tab, activeTab === 'list' && styles.tabActive]}
          onPress={() => setActiveTab('list')}
          accessibilityRole="tab"
          accessibilityState={{ selected: activeTab === 'list' }}
          accessibilityLabel={`Tab daftar armada, ${vehicles.length} kendaraan`}
        >
          <Ionicons name="list-outline" size={16} color={activeTab === 'list' ? Colors.primaryStart : Colors.textTertiary} />
          <Text style={[styles.tabText, activeTab === 'list' && styles.tabTextActive]}>
            Daftar ({vehicles.length})
          </Text>
        </TouchableOpacity>
      </View>

      {/* Map View */}
      {activeTab === 'map' && (
        <View style={{ flex: 1 }}>
          <WebView
            key={webViewKey}
            ref={webViewRef}
            source={{ html: mapHtml }}
            style={styles.map}
            javaScriptEnabled
            domStorageEnabled
            originWhitelist={['https://*']}
            onLoad={() => setMapError(false)}
            onError={(e) => { console.warn('[FleetTracking] WebView error:', e.nativeEvent); setMapError(true); }}
            // Ronde 3 (D-25): gagal HTTP (mis. file peta diblokir)
            // juga tampilkan overlay error, bukan peta kosong.
            onHttpError={(e) => { console.warn('[FleetTracking] WebView HTTP error:', e.nativeEvent); setMapError(true); }}
          />
          {/* UI-144 (kat. D): peta gagal dimuat — overlay error + muat ulang. */}
          {mapError && (
            <View style={styles.mapErrorOverlay}>
              <Ionicons name="map-outline" size={40} color={Colors.textTertiary} />
              <Text style={styles.mapErrorTitle}>Peta Gagal Dimuat</Text>
              <Text style={styles.mapErrorDesc}>Periksa koneksi internet, lalu muat ulang peta.</Text>
              <TouchableOpacity
                style={styles.mapRetryBtn}
                onPress={() => { setMapError(false); setWebViewKey((k) => k + 1); }}
                accessibilityRole="button"
                accessibilityLabel="Muat ulang peta"
              >
                <Text style={styles.mapRetryBtnText}>Muat Ulang Peta</Text>
              </TouchableOpacity>
            </View>
          )}
          {/* Floating vehicle quick-select list */}
          {vehicles.filter((v) => v.lastLocation).length > 0 && (
            <View style={styles.mapVehicleList}>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }}>
                {vehicles
                  .filter((v) => v.lastLocation)
                  .map((v) => {
                    const cfg = getStatusConfig(v.status);
                    const isTracking = trackingVehicleId === v.id;
                    return (
                      <TouchableOpacity
                        key={v.id}
                        style={[
                          styles.mapVehicleChip,
                          isTracking && { borderColor: cfg.color, backgroundColor: cfg.bg },
                        ]}
                        accessibilityRole="button"
                        accessibilityLabel={`Armada ${v.plateNumber}, status ${cfg.label}${isTracking ? ', sedang tracking' : ''}`}
                        onPress={() => {
                          if (isTracking) {
                            stopTracking();
                          } else {
                            setSelectedVehicle(v);
                            setActiveTab('list');
                          }
                        }}
                      >
                        <View style={[styles.mapChipDot, { backgroundColor: cfg.color }]} />
                        <Text style={styles.mapChipText}>{v.plateNumber}</Text>
                        {isTracking && (
                          <Ionicons name="radio-button-on" size={10} color={cfg.color} />
                        )}
                      </TouchableOpacity>
                    );
                  })}
              </ScrollView>
            </View>
          )}
        </View>
      )}

      {/* List View */}
      {activeTab === 'list' && (
        <FlatList
            removeClippedSubviews={true}
            initialNumToRender={15}
            maxToRenderPerBatch={10}
            windowSize={5}
          data={vehicles}
          keyExtractor={(item) => item.id}
          contentContainerStyle={styles.listContent}
          refreshControl={
            <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={Colors.primaryStart} />
          }
          ListEmptyComponent={
            <View style={styles.emptyState}>
              {loadError ? (
                <>
                  <Ionicons name="cloud-offline-outline" size={56} color={Colors.textMuted} />
                  <Text style={styles.emptyTitle}>Gagal Memuat Armada</Text>
                  <Text style={styles.emptyDesc}>{loadError}</Text>
                  <TouchableOpacity
                    style={styles.retryButton}
                    onPress={() => {
                      setLoadError('');
                      setLoading(true);
                      loadVehicles();
                    }}
                  >
                    <Text style={styles.retryButtonText}>Coba Lagi</Text>
                  </TouchableOpacity>
                </>
              ) : (
                <>
                  <Ionicons name="car-outline" size={56} color={Colors.textMuted} />
                  <Text style={styles.emptyTitle}>{isKasir ? 'Belum Ada Penugasan' : 'Belum Ada Armada'}</Text>
                  <Text style={styles.emptyDesc}>
                    {isSuperAdmin
                      ? 'Tambahkan armada pertama Anda dengan menekan tombol + di atas.'
                      : isKasir
                        ? 'Kamu belum ditugaskan ke kendaraan apa pun — hubungi admin.'
                        : 'Belum ada armada yang terdaftar.'}
                  </Text>
                </>
              )}
            </View>
          }
          renderItem={({ item: vehicle }) => {
            const cfg = getStatusConfig(vehicle.status);
            const isTracking = trackingVehicleId === vehicle.id;
            // WS-1 (25 Nov 2026): tombol GPS "Mulai" HANYA untuk sopir yang
            // ditugaskan ke kendaraan ini (utama/pendamping), dari HP-nya
            // sendiri. ADMIN/SUPER_ADMIN tidak boleh memulai GPS — mereka
            // hanya memantau dari peta. (API location tetap menerima ADMIN+,
            // sengaja tidak diubah — lihat NOTES WS-1.)
            const canTrack =
              !!user && (user.id === vehicle.driverUserId || user.id === vehicle.coDriverUserId);
            const typeIcon = VEHICLE_TYPE_ICONS[vehicle.vehicleType] || 'car-outline';

            return (
              <GlassCard
                padding={0}
                style={StyleSheet.flatten([
                  styles.vehicleCard,
                  isTracking ? { borderColor: Colors.success, borderWidth: 2 } : {},
                ])}
              >
                <TouchableOpacity
                  style={styles.vehicleCardInner}
                  onPress={() => setSelectedVehicle(selectedVehicle?.id === vehicle.id ? null : vehicle)}
                  activeOpacity={0.8}
                >
                  {/* Left: Icon + Plate */}
                  <View style={styles.vehicleLeft}>
                    <View style={[styles.vehicleIconBg, { backgroundColor: cfg.bg }]}>
                      <Ionicons name={typeIcon as any} size={22} color={cfg.color} />
                    </View>
                    <View style={{ flex: 1 }}>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                        <Text style={styles.vehiclePlate} numberOfLines={1}>{vehicle.plateNumber}</Text>
                        {isTracking && (
                          <Animated.View style={[styles.trackingDot, { transform: [{ scale: pulseAnim }] }]} />
                        )}
                      </View>
                      <Text style={styles.vehicleType} numberOfLines={1}>
                        {vehicle.vehicleType}
                        {vehicle.brand ? ` • ${vehicle.brand}` : ''}
                        {vehicle.year ? ` ${vehicle.year}` : ''}
                      </Text>
                    </View>
                  </View>

                  {/* Right: Status */}
                  <View style={[styles.statusBadge, { backgroundColor: cfg.bg }]}>
                    <Ionicons name={cfg.icon as any} size={10} color={cfg.color} />
                    <Text style={[styles.statusText, { color: cfg.color }]}>{cfg.label}</Text>
                  </View>
                </TouchableOpacity>

                {/* Expanded Detail */}
                {selectedVehicle?.id === vehicle.id && (
                  <View style={styles.vehicleDetail}>
                    {/* Driver Info */}
                    <View style={styles.detailRow}>
                      <Ionicons name="person-outline" size={14} color={Colors.textTertiary} />
                      <Text style={styles.detailLabel}>Sopir:</Text>
                      <Text style={styles.detailValue} numberOfLines={1}>{vehicle.driverName}</Text>
                    </View>
                    {vehicle.driverPhone && (
                      <View style={styles.detailRow}>
                        <Ionicons name="call-outline" size={14} color={Colors.textTertiary} />
                        <Text style={styles.detailLabel}>HP:</Text>
                        <Text style={styles.detailValue} numberOfLines={1}>{vehicle.driverPhone}</Text>
                      </View>
                    )}

                    {/* Last Location */}
                    {vehicle.lastLocation ? (
                      <>
                        <View style={styles.detailRow}>
                          <Ionicons name="location-outline" size={14} color={Colors.textTertiary} />
                          <Text style={styles.detailLabel}>Lokasi:</Text>
                          <Text style={[styles.detailValue, { flex: 1 }]} numberOfLines={1}>
                            {vehicle.lastLocation.address ||
                              `${vehicle.lastLocation.latitude.toFixed(5)}, ${vehicle.lastLocation.longitude.toFixed(5)}`}
                          </Text>
                        </View>
                        <View style={styles.detailRow}>
                          <Ionicons name="time-outline" size={14} color={Colors.textTertiary} />
                          <Text style={styles.detailLabel}>Update:</Text>
                          {/* UI-145 (kat. E/D): tanggal memakai formatDateTime
                              (guard + zona WITA) — dulu toLocaleString tanpa
                              guard bisa tampil "Invalid Date". */}
                          <Text style={styles.detailValue} numberOfLines={1}>
                            {formatDateTime(vehicle.lastLocation.updatedAt)}
                          </Text>
                        </View>
                      </>
                    ) : (
                      <Text style={styles.noLocText}>Belum ada data lokasi</Text>
                    )}

                    {/* Registered */}
                    <View style={styles.detailRow}>
                      <Ionicons name="calendar-outline" size={14} color={Colors.textTertiary} />
                      <Text style={styles.detailLabel}>Terdaftar:</Text>
                      <Text style={styles.detailValue} numberOfLines={1}>
                        {formatDate(vehicle.registeredAt)}
                      </Text>
                    </View>

                    {/* Action Buttons */}
                    <View style={styles.actionRow}>
                      <TouchableOpacity
                        disabled={!canTrack}
                        style={[
                          styles.actionBtn,
                          { backgroundColor: Colors.success + '15', borderColor: Colors.success + '40' },
                          !canTrack && { opacity: 0.45 },
                        ]}
                        accessibilityRole="button"
                        accessibilityLabel={isTracking ? `Berhenti GPS armada ${vehicle.plateNumber}` : `Mulai GPS armada ${vehicle.plateNumber}`}
                        onPress={() => {
                          if (isTracking) {
                            stopTracking();
                          } else {
                            startTracking(vehicle.id);
                          }
                        }}
                      >
                        <Ionicons
                          name={isTracking ? 'stop-circle-outline' : 'navigate-outline'}
                          size={16}
                          color={isTracking ? Colors.error : Colors.success}
                        />
                        <Text style={[styles.actionBtnText, { color: isTracking ? Colors.error : Colors.success }]}>
                          {isTracking ? 'Stop GPS' : 'Mulai GPS'}
                        </Text>
                      </TouchableOpacity>

                      <TouchableOpacity
                        style={[styles.actionBtn, { backgroundColor: Colors.info + '15', borderColor: Colors.info + '40' }]}
                        accessibilityRole="button"
                        accessibilityLabel={`Lihat armada ${vehicle.plateNumber} di peta`}
                        onPress={() => {
                          setActiveTab('map');
                        }}
                      >
                        <Ionicons name="map-outline" size={16} color={Colors.info} />
                        <Text style={[styles.actionBtnText, { color: Colors.info }]}>Lihat Peta</Text>
                      </TouchableOpacity>

                      {isSuperAdmin && (
                        <TouchableOpacity
                          style={[styles.actionBtn, { backgroundColor: Colors.warning + '15', borderColor: Colors.warning + '40' }]}
                          accessibilityRole="button"
                          accessibilityLabel={`Edit armada ${vehicle.plateNumber}`}
                          onPress={() => {
                            setEditingVehicle(vehicle);
                            setShowForm(true);
                          }}
                        >
                          <Ionicons name="pencil-outline" size={16} color={Colors.warning} />
                          <Text style={[styles.actionBtnText, { color: Colors.warning }]}>Edit</Text>
                        </TouchableOpacity>
                      )}

                      {isSuperAdmin && (
                        <TouchableOpacity
                          style={[styles.actionBtn, { backgroundColor: Colors.error + '15', borderColor: Colors.error + '40' }]}
                          accessibilityRole="button"
                          accessibilityLabel={`Hapus armada ${vehicle.plateNumber}`}
                          onPress={() => handleDeleteVehicle(vehicle)}
                        >
                          <Ionicons name="trash-outline" size={16} color={Colors.error} />
                          <Text style={[styles.actionBtnText, { color: Colors.error }]}>Hapus</Text>
                        </TouchableOpacity>
                      )}
                    </View>

                    {!canTrack && (
                      <Text style={styles.trackHintText}>
                        Hanya sopir yang ditugaskan ke kendaraan ini yang bisa mengirim GPS.
                      </Text>
                    )}
                  </View>
                )}
              </GlassCard>
            );
          }}
        />
      )}

      {/* Add/Edit Vehicle Form */}
      <VehicleFormModal
        visible={showForm}
        vehicle={editingVehicle}
        onClose={() => { setShowForm(false); setEditingVehicle(null); }}
        onSave={handleSaveVehicle}
        saving={saving}
      />
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: 'transparent' },  // WS-6: tembus ke AppBackground app-wide
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    height: 64,
    backgroundColor: Colors.surface,
    borderBottomWidth: 1,
    borderColor: Colors.border,
    paddingHorizontal: Spacing.lg,
    gap: 4,
  },
  headerTitle: {
    fontSize: FontSize.md,
    fontWeight: FontWeight.bold,
    color: Colors.textPrimary,
    letterSpacing: 0.5,
  },
  liveIndicator: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    marginTop: 2,
  },
  liveDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: Colors.success,
  },
  liveText: {
    fontSize: 9,
    fontWeight: FontWeight.bold,
    color: Colors.success,
    letterSpacing: 0.5,
  },
  addBtn: {
    width: 36,
    height: 36,
    borderRadius: BorderRadius.md,
    backgroundColor: Colors.primaryStart,
    alignItems: 'center',
    justifyContent: 'center',
    ...Shadow.sm,
  },
  stopTrackingBtn: {
    width: 36,
    height: 36,
    borderRadius: BorderRadius.md,
    backgroundColor: Colors.error + '15',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: Colors.error + '30',
  },
  permBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: Colors.warning + '15',
    paddingHorizontal: Spacing.lg,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderColor: Colors.warning + '30',
  },
  permBannerText: {
    flex: 1,
    fontSize: FontSize.xs,
    color: Colors.warning,
    fontWeight: FontWeight.medium,
  },
  statsScroll: {
    backgroundColor: Colors.surface,
    borderBottomWidth: 1,
    borderColor: Colors.border,
    maxHeight: 60,
  },
  statsRow: {
    flexDirection: 'row',
    paddingHorizontal: Spacing.lg,
    paddingVertical: Spacing.sm,
    gap: Spacing.md,
    alignItems: 'center',
  },
  statChip: {
    alignItems: 'center',
    paddingHorizontal: Spacing.lg,
    paddingVertical: 4,
    borderRadius: BorderRadius.md,
    backgroundColor: Colors.background,
    borderWidth: 1,
    borderColor: Colors.border,
    minWidth: 64,
  },
  statNum: {
    fontSize: FontSize.lg,
    fontWeight: FontWeight.bold,
  },
  statLabel: {
    fontSize: 9,
    color: Colors.textTertiary,
    fontWeight: FontWeight.semibold,
    marginTop: 1,
  },
  tabBar: {
    flexDirection: 'row',
    backgroundColor: Colors.surface,
    borderBottomWidth: 1,
    borderColor: Colors.border,
  },
  tab: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 12,
    minHeight: 48,
    borderBottomWidth: 2,
    borderBottomColor: 'transparent',
  },
  tabActive: {
    borderBottomColor: Colors.primaryStart,
  },
  tabText: {
    fontSize: FontSize.sm,
    fontWeight: FontWeight.semibold,
    color: Colors.textTertiary,
  },
  tabTextActive: {
    color: Colors.primaryStart,
  },
  map: {
    flex: 1,
  },
  // UI-144 (kat. D): overlay error peta WebView.
  mapErrorOverlay: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: 0,
    right: 0,
    backgroundColor: Colors.background,
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.sm,
    padding: Spacing.xl,
  },
  mapErrorTitle: {
    fontSize: FontSize.lg,
    fontWeight: FontWeight.bold,
    color: Colors.textPrimary,
    marginTop: Spacing.sm,
  },
  mapErrorDesc: {
    fontSize: FontSize.sm,
    color: Colors.textSecondary,
    textAlign: 'center',
    lineHeight: 20,
  },
  mapRetryBtn: {
    marginTop: Spacing.md,
    backgroundColor: Colors.primaryStart,
    paddingHorizontal: Spacing.xl,
    paddingVertical: Spacing.md,
    minHeight: 48,
    borderRadius: BorderRadius.md,
  },
  mapRetryBtnText: {
    color: '#fff',
    fontSize: FontSize.sm,
    fontWeight: FontWeight.bold,
  },
  mapVehicleList: {
    position: 'absolute',
    bottom: 16,
    left: 8,
    right: 8,
  },
  mapVehicleChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: Colors.surface,
    borderRadius: BorderRadius.full,
    paddingHorizontal: 12,
    paddingVertical: 8,
    minHeight: 36,
    marginRight: 6,
    borderWidth: 1.5,
    borderColor: Colors.border,
    ...Shadow.sm,
  },
  mapChipDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  mapChipText: {
    fontSize: 11,
    fontWeight: FontWeight.bold,
    color: Colors.textPrimary,
  },
  listContent: {
    padding: Spacing.lg,
    paddingBottom: Spacing['3xl'],
    gap: Spacing.md,
  },
  vehicleCard: {
    overflow: 'hidden',
  },
  vehicleCardInner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: Spacing.md,
  },
  vehicleLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
    flex: 1,
  },
  vehicleIconBg: {
    width: 44,
    height: 44,
    borderRadius: BorderRadius.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  vehiclePlate: {
    fontSize: FontSize.md,
    fontWeight: FontWeight.bold,
    color: Colors.textPrimary,
    letterSpacing: 0.5,
  },
  vehicleType: {
    fontSize: FontSize.xs,
    color: Colors.textTertiary,
    marginTop: 2,
  },
  trackingDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: Colors.success,
  },
  statusBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: BorderRadius.full,
  },
  statusText: {
    fontSize: 10,
    fontWeight: FontWeight.bold,
  },
  vehicleDetail: {
    borderTopWidth: 1,
    borderColor: Colors.border,
    padding: Spacing.md,
    backgroundColor: Colors.background,
    gap: 6,
  },
  detailRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  detailLabel: {
    fontSize: FontSize.xs,
    color: Colors.textTertiary,
    minWidth: 60,
  },
  detailValue: {
    fontSize: FontSize.xs,
    fontWeight: FontWeight.medium,
    color: Colors.textSecondary,
    flexShrink: 1,
  },
  noLocText: {
    fontSize: FontSize.xs,
    color: Colors.textMuted,
    fontStyle: 'italic',
    textAlign: 'center',
    marginVertical: 4,
  },
  actionRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: Spacing.sm,
  },
  actionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 8,
    minHeight: 40,
    borderRadius: BorderRadius.sm,
    borderWidth: 1,
  },
  actionBtnText: {
    fontSize: 11,
    fontWeight: FontWeight.bold,
  },
  emptyState: {
    alignItems: 'center',
    justifyContent: 'center',
    padding: Spacing['4xl'],
    gap: Spacing.md,
    marginTop: Spacing['3xl'],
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
    lineHeight: 20,
  },
  retryButton: {
    marginTop: Spacing.md,
    backgroundColor: Colors.primaryStart,
    paddingHorizontal: Spacing.xl,
    paddingVertical: Spacing.md,
    borderRadius: BorderRadius.md,
  },
  retryButtonText: {
    color: '#fff',
    fontSize: FontSize.sm,
    fontWeight: FontWeight.bold,
  },
  trackHintText: {
    marginTop: Spacing.sm,
    fontSize: FontSize.xs,
    color: Colors.textSecondary,
    textAlign: 'center',
  },
  loadingContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  loadingText: {
    fontSize: FontSize.sm,
    color: Colors.textSecondary,
    marginTop: 8,
  },
});

const fmStyles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: Colors.overlay,
    justifyContent: 'flex-end',
  },
  sheet: {
    backgroundColor: Colors.surface,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    maxHeight: '90%',
    ...Shadow.lg,
  },
  sheetHandle: {
    width: 40,
    height: 4,
    borderRadius: 2,
    backgroundColor: Colors.border,
    alignSelf: 'center',
    marginTop: 12,
    marginBottom: 8,
  },
  sheetHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: Spacing.xl,
    paddingVertical: Spacing.md,
    borderBottomWidth: 1,
    borderColor: Colors.border,
  },
  sheetTitle: {
    fontSize: FontSize.lg,
    fontWeight: FontWeight.bold,
    color: Colors.textPrimary,
  },
  form: {
    flex: 1,
    padding: Spacing.xl,
  },
  label: {
    fontSize: FontSize.xs,
    fontWeight: FontWeight.bold,
    color: Colors.textSecondary,
    marginBottom: 6,
    marginTop: 12,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  input: {
    backgroundColor: Colors.background,
    borderWidth: 1.5,
    borderColor: Colors.border,
    borderRadius: BorderRadius.md,
    height: 48,
    paddingHorizontal: Spacing.md,
    fontSize: FontSize.md,
    color: Colors.textPrimary,
  },
  // UI-143 (kat. C): field error + pesan inline di bawah field.
  inputError: {
    borderColor: Colors.error,
  },
  fieldError: {
    fontSize: 11,
    color: Colors.error,
    marginTop: 4,
  },
  chipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 4,
  },
  chip: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    minHeight: 36,
    borderRadius: BorderRadius.full,
    backgroundColor: Colors.background,
    borderWidth: 1.5,
    borderColor: Colors.border,
  },
  chipActive: {
    backgroundColor: Colors.primaryStart + '15',
    borderColor: Colors.primaryStart,
  },
  chipText: {
    fontSize: FontSize.xs,
    fontWeight: FontWeight.semibold,
    color: Colors.textTertiary,
  },
  chipTextActive: {
    color: Colors.primaryStart,
  },
  row2: {
    flexDirection: 'row',
  },
  saveBtn: {
    marginTop: Spacing.xl,
    backgroundColor: Colors.primaryStart,
    borderRadius: BorderRadius.md,
    padding: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  saveBtnText: {
    color: '#fff',
    fontSize: FontSize.md,
    fontWeight: FontWeight.bold,
  },
});

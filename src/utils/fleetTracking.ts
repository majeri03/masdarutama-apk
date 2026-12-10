/**
 * fleetTracking.ts — util bersama untuk tracking armada (ronde 3, S-L02).
 *
 * Nama task background dipakai FleetTrackingScreen DAN logout: saat
 * logout, tracking HARUS dimatikan — sebelumnya `active_tracking_vehicle_id`
 * hanya dihapus `stopTracking()` di layar, jadi logout dari layar lain
 * membiarkan lokasi kendaraan pemilik lama terus diunggah untuk pengguna
 * berikutnya di HP yang sama.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Location from 'expo-location';
import * as TaskManager from 'expo-task-manager';

export const BACKGROUND_FLEET_LOCATION_TASK = 'BACKGROUND_FLEET_LOCATION_TASK';
export const ACTIVE_TRACKING_VEHICLE_KEY = 'active_tracking_vehicle_id';

/** Matikan tracking armada sepenuhnya (dipakai logout). Tidak melempar. */
export async function stopFleetTrackingOnLogout(): Promise<void> {
  try {
    const isRegistered = await TaskManager.isTaskRegisteredAsync(BACKGROUND_FLEET_LOCATION_TASK).catch(() => false);
    if (isRegistered) {
      await Location.stopLocationUpdatesAsync(BACKGROUND_FLEET_LOCATION_TASK).catch(() => {});
    }
  } catch {
    // Tracking sudah mati / tidak terdaftar — lanjut hapus kunci.
  }
  try {
    await AsyncStorage.removeItem(ACTIVE_TRACKING_VEHICLE_KEY);
  } catch {
    // Gagal hapus kunci tidak boleh menggagalkan logout.
  }
}

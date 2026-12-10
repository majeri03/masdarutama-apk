// Ronde 3 (UI-149): tombol pintas mengambang (FAB) bisa menutupi tombol
// layar. Selain bisa di-drag, pengguna kini bisa menyembunyikannya dari
// menu FAB itu sendiri; saklar untuk memunculkan lagi ada di Pengaturan.
// Status disimpan di AsyncStorage supaya bertahan sesudah restart.
import AsyncStorage from '@react-native-async-storage/async-storage';

const KEY = 'floating_shortcut_hidden';

type Listener = () => void;
const listeners = new Set<Listener>();

const notify = () => {
  listeners.forEach((cb) => cb());
};

export const subscribeFloatingShortcutVisibility = (cb: Listener): (() => void) => {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
};

export const isFloatingShortcutHidden = async (): Promise<boolean> => {
  try {
    return (await AsyncStorage.getItem(KEY)) === '1';
  } catch {
    return false;
  }
};

export const setFloatingShortcutHidden = async (hidden: boolean): Promise<void> => {
  try {
    if (hidden) {
      await AsyncStorage.setItem(KEY, '1');
    } else {
      await AsyncStorage.removeItem(KEY);
    }
  } catch {
    // Gagal simpan — tetap beri tahu UI agar saklar tidak macet.
  }
  notify();
};

import { Alert } from 'react-native';
import Toast, { ToastShowParams } from 'react-native-toast-message';

// UI-001 (audit UI 9 Des 2026): dulu ketiga method menampilkan Toast DAN
// Alert.alert native. Akibatnya setiap toast — termasuk info sepele —
// memblokir layar sampai diketuk OK, dan toast di belakang Alert tidak
// terbaca. Sekarang success/info hanya toast (ringan, non-blokir).
// Error TETAP memakai Alert: RN Modal dirender native di atas Toast root,
// jadi di dalam modal mana pun toast tidak terlihat; dialog adalah
// satu-satunya kanal yang pasti terlihat untuk kesalahan. Validasi form
// sebaiknya bermigrasi ke pesan inline dekat field (lihat rekomendasi
// laporan UI) supaya error validasi pun tidak perlu dialog.
export const AppToast = {
  success: (title: string, message?: string, props?: ToastShowParams) => {
    Toast.show({
      type: 'success',
      text1: title,
      text2: message,
      position: 'top',
      visibilityTime: 4000,
      autoHide: true,
      topOffset: 50,
      ...props,
    });
  },

  error: (title: string, message?: string, props?: ToastShowParams) => {
    Toast.show({
      type: 'error',
      text1: title,
      text2: message,
      position: 'top',
      visibilityTime: 5000,
      autoHide: true,
      topOffset: 50,
      ...props,
    });
    Alert.alert(title, message || '');
  },

  info: (title: string, message?: string, props?: ToastShowParams) => {
    Toast.show({
      type: 'info',
      text1: title,
      text2: message,
      position: 'top',
      visibilityTime: 4000,
      autoHide: true,
      topOffset: 50,
      ...props,
    });
  },
};

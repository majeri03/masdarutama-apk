import React, { useRef, useEffect, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  Modal,
  TouchableOpacity,
  TouchableWithoutFeedback,
  Dimensions,
  Animated,
  ScrollView,
  Image,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useSidebarStore } from '../../stores/sidebar.store';
import { useAuthStore } from '../../stores/auth.store';
import type { Role } from '../../types';
import { useNotificationStore } from '../../stores/notification.store';
import { Colors, BorderRadius, Spacing, FontSize, FontWeight, Shadow } from '../../constants/theme';
import { BlurView } from 'expo-blur';
import { LinearGradient } from 'expo-linear-gradient';
import { navigationRef } from '../../utils/navigation';
import { CURRENT_VERSION } from '../../services/update.service';

const { width: SCREEN_WIDTH } = Dimensions.get('window');
const DRAWER_WIDTH = SCREEN_WIDTH * 0.78;

interface MenuRoute {
  name: string;
  label: string;
  icon: string;
}

export const SidebarDrawer: React.FC = () => {
  const { isOpen, closeSidebar } = useSidebarStore();
  const { user, logout } = useAuthStore();
  const deliveriesPending = useNotificationStore((state) => state.deliveriesPending);


  // Animation value
  const slideAnim = useRef(new Animated.Value(-DRAWER_WIDTH)).current;
  const fadeAnim = useRef(new Animated.Value(0)).current;

  // UI-014: dulu `if (!isOpen) return null` langsung melepas komponen,
  // jadi animasi tutup (200ms) tidak pernah terlihat — drawer hilang
  // seketika. `shouldRender` menahan Modal sampai animasi tutup selesai.
  const [shouldRender, setShouldRender] = useState(isOpen);

  useEffect(() => {
    if (isOpen) {
      setShouldRender(true);
      // Animate open
      Animated.parallel([
        Animated.timing(slideAnim, {
          toValue: 0,
          duration: 250,
          useNativeDriver: true,
        }),
        Animated.timing(fadeAnim, {
          toValue: 1,
          duration: 250,
          useNativeDriver: true,
        }),
      ]).start();
      return;
    }
    // Animate close
    Animated.parallel([
      Animated.timing(slideAnim, {
        toValue: -DRAWER_WIDTH,
        duration: 200,
        useNativeDriver: true,
      }),
      Animated.timing(fadeAnim, {
        toValue: 0,
        duration: 200,
        useNativeDriver: true,
      }),
    ]).start();
    const timer = setTimeout(() => setShouldRender(false), 210);
    return () => clearTimeout(timer);
  }, [isOpen]);

  const allowedPages = useAuthStore((state) => state.allowedPages);
  const hasMinRole = useAuthStore((state) => state.hasMinRole);

  const handleNavigate = (routeName: string) => {
    closeSidebar();

    // Defer navigation slightly to allow drawer closing animation to finish
    setTimeout(() => {
      if (navigationRef.isReady()) {
        // Check if route is a MainTabNavigator route or outside stack route
        const tabRoutes = ['Dashboard', 'POS', 'Products', 'History', 'Reports', 'Settings'];
        if (tabRoutes.includes(routeName)) {
          (navigationRef as any).navigate('Main', { screen: routeName });
        } else {
          (navigationRef as any).navigate(routeName);
        }
      }
    }, 150);
  };

  const handleLogout = () => {
    closeSidebar();
    setTimeout(() => {
      logout();
    }, 150);
  };

  interface MenuRouteWithKey extends MenuRoute {
    pageKey?: string;
    // Peran minimum (hierarki SUPER_ADMIN 3 > ADMIN 2 > KASIR 1).
    // Dipakai Salesman, Poin & Tracking Armada: aturannya KASIR+ boleh baca
    // — kalau memakai pageKey, menu akan hilang untuk KASIR karena matriks
    // Akses Halaman default-nya nonaktif untuk ADMIN/KASIR. Jangan tambah
    // pageKey di sini.
    minRole?: Role;
  }

  const routes: MenuRouteWithKey[] = [
    // WS-1 (25 Nov 2026): tanpa pageKey — pakai minRole seperti Salesman &
    // Poin. Kunci 'fleet_tracking' tidak pernah ada di PAGE_KEYS backend,
    // jadi menu ini tidak pernah muncul untuk ADMIN/KASIR lewat matriks
    // (lihat CATATAN investigasi armada). KASIR+ boleh buka layar; KASIR
    // yang tidak ditugaskan hanya melihat empty state penugasan.
    { name: 'FleetTracking', label: 'Tracking Armada', icon: 'car-outline', minRole: 'KASIR' },
    { name: 'StockOpname', label: 'Stock Opname', icon: 'clipboard-outline', pageKey: 'stock_opname' },
    // APK-SEC-03 (audit 7 Des 2026): rute-rute ini sebelumnya TANPA
    // pageKey/minRole sehingga `filteredRoutes` mengembalikan `true`
    // untuk semua role. Tidak ada pageKey 'delivery'/'debt'/'customers'/
    // 'device_settings' di matriks backend (PAGE_KEYS hanya berisi
    // pos/reports_settings/po/invoice_layout/stock_opname), jadi
    // memakai pageKey palsu akan MENYEMBUNYIKAN menu dari KASIR begitu
    // server mengembalikan matriks asli. Gerbangnya lantai role KASIR:
    // membaca Surat Jalan/Utang/Pelanggan BOLEH untuk KASIR (keputusan
    // pemilik 22 Nov 2026, H6); aksi tulis di dalam tiap layar sudah
    // dijaga isAdmin() + server (403). Pengaturan Perangkat hanya
    // konfigurasi perangkat lokal (printer/Bluetooth), bukan data toko.
    { name: 'Delivery', label: 'Surat Jalan & Pengiriman', icon: 'paper-plane-outline', minRole: 'KASIR' },
    { name: 'Purchase', label: 'Purchase Order (PO)', icon: 'cart-outline', pageKey: 'po' },
    { name: 'Debt', label: 'Manajemen Utang & Piutang', icon: 'journal-outline', minRole: 'KASIR' },
    { name: 'InvoiceLayout', label: 'Desain & Layout Invoice', icon: 'color-palette-outline', pageKey: 'invoice_layout' },
    { name: 'DeviceSettings', label: 'Pengaturan Perangkat & Printer', icon: 'print-outline', minRole: 'KASIR' },
    { name: 'Customers', label: 'Pelanggan', icon: 'people-outline', minRole: 'KASIR' },
    // Pisah Sales & Poin (24 Nov 2026): dulunya hanya tab di Pengaturan web.
    // KASIR+ boleh baca; tulis tetap SUPER_ADMIN saja (dicek di layar +
    // server). Tanpa pageKey — lihat komentar minRole di atas.
    { name: 'Salesmen', label: 'Salesman', icon: 'people-outline', minRole: 'KASIR' },
    { name: 'Points', label: 'Poin Loyalitas', icon: 'star-outline', minRole: 'KASIR' },
  ];

  const filteredRoutes = routes.filter((route) => {
    const role = (user?.role || '').toUpperCase();
    if (role === 'SUPER_ADMIN') return true;
    if (route.minRole) {
      return hasMinRole(route.minRole);
    }
    if (route.pageKey) {
      return allowedPages.includes(route.pageKey);
    }
    // APK-SEC-03: fail-closed — rute tanpa minRole/pageKey TIDAK
    // ditampilkan (dulu `return true`). Setiap menu baru wajib diberi
    // gerbang eksplisit di atas.
    return false;
  });

  if (!shouldRender) return null;

  return (
    <Modal
      transparent
      visible={shouldRender}
      onRequestClose={closeSidebar}
      animationType="none"
    >
      <View style={styles.container}>
        {/* Backdrop overlay */}
        <TouchableWithoutFeedback onPress={closeSidebar}>
          <Animated.View style={[styles.backdrop, { opacity: fadeAnim }]} />
        </TouchableWithoutFeedback>

        {/* Drawer Content Panel */}
        <Animated.View style={[styles.drawerPanel, { transform: [{ translateX: slideAnim }] }]}>
          <BlurView intensity={40} tint="light" style={styles.blurWrapper}>
            <LinearGradient
              colors={['rgba(255, 255, 255, 0.95)', 'rgba(245, 245, 244, 0.85)']}
              style={styles.gradientWrapper}
            >
              <SafeAreaView style={styles.safeArea}>
                {/* Store & User Profile Header */}
                <View style={styles.header}>
                  <View style={styles.logoRow}>
                    <View style={[styles.logoBg, { backgroundColor: 'transparent', padding: 2 }]}>
                      <Image
                        source={require('../../../assets/logomasdarutama.png')}
                        style={{ width: 40, height: 40, borderRadius: 8 }}
                        resizeMode="contain"
                      />
                    </View>
                    <View>
                      <Text style={styles.storeName}>TB Masdar Utama</Text>
                      <Text style={styles.storeTagline}>Aplikasi Kasir Premium</Text>
                    </View>
                  </View>

                  <View style={styles.profileBox}>
                    <View style={styles.avatar}>
                      <Text style={styles.avatarText}>{user?.name?.charAt(0) || 'K'}</Text>
                    </View>
                    <View style={styles.profileInfo}>
                      <Text style={styles.userName}>{user?.name || 'Kasir'}</Text>
                      <View style={styles.roleBadge}>
                        <Text style={styles.roleText}>{user?.role || 'KASIR'}</Text>
                      </View>
                    </View>
                  </View>
                </View>

                <ScrollView style={styles.menuScroll} contentContainerStyle={styles.menuContent}>
                  <Text style={styles.menuSectionTitle}>Navigasi Fitur</Text>
                  {filteredRoutes.map((route) => {
                    // Check for badges
                    let badgeCount = 0;
                    if (route.name === 'Delivery') badgeCount = deliveriesPending;

                    return (
                      <TouchableOpacity
                        key={route.name}
                        style={styles.menuItem}
                        onPress={() => handleNavigate(route.name)}
                        accessible
                        accessibilityRole="button"
                        accessibilityLabel={route.label}
                      >
                        <View style={styles.menuItemLeft}>
                          <View style={styles.menuIconBg}>
                            <Ionicons name={route.icon as any} size={20} color={Colors.primaryStart} />
                          </View>
                          <Text style={styles.menuItemLabel}>{route.label}</Text>
                        </View>
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                          {badgeCount > 0 && (
                            <View style={{ backgroundColor: Colors.error, paddingHorizontal: 6, paddingVertical: 2, borderRadius: 10 }}>
                              <Text style={{ color: 'white', fontSize: 10, fontWeight: 'bold' }}>{badgeCount > 99 ? '99+' : badgeCount}</Text>
                            </View>
                          )}
                          <Ionicons name="chevron-forward" size={16} color={Colors.textTertiary} />
                        </View>
                      </TouchableOpacity>
                    );
                  })}
                </ScrollView>

                {/* Footer Section */}
                <View style={styles.footer}>
                  <TouchableOpacity
                    style={styles.logoutBtn}
                    onPress={handleLogout}
                    accessible
                    accessibilityRole="button"
                    accessibilityLabel="Keluar Sesi Kasir"
                  >
                    <Ionicons name="log-out-outline" size={20} color={Colors.error} />
                    <Text style={styles.logoutText}>Keluar Sesi Kasir</Text>
                  </TouchableOpacity>
                  <Text style={styles.versionText}>Versi {CURRENT_VERSION} • TB Masdar Utama</Text>
                </View>
              </SafeAreaView>
            </LinearGradient>
          </BlurView>
        </Animated.View>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    flexDirection: 'row',
  },
  backdrop: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: Colors.overlay, // WS-4: samakan dengan dim modal lain (0.60, dulu 0.40)
  },
  drawerPanel: {
    width: DRAWER_WIDTH,
    height: '100%',
    backgroundColor: 'transparent',
    borderTopRightRadius: BorderRadius.xl,
    borderBottomRightRadius: BorderRadius.xl,
    overflow: 'hidden',
    ...Shadow.lg,
  },
  blurWrapper: {
    flex: 1,
  },
  gradientWrapper: {
    flex: 1,
    borderRightWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.5)',
  },
  safeArea: {
    flex: 1,
  },
  header: {
    padding: Spacing.lg,
    borderBottomWidth: 1,
    borderColor: 'rgba(0, 0, 0, 0.05)',
  },
  logoRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    marginBottom: Spacing.lg,
  },
  logoBg: {
    width: 40,
    height: 40,
    borderRadius: BorderRadius.md,
    backgroundColor: Colors.primaryStart + '15',
    alignItems: 'center',
    justifyContent: 'center',
  },
  storeName: {
    fontSize: FontSize.md,
    fontWeight: FontWeight.bold,
    color: Colors.textPrimary,
  },
  storeTagline: {
    fontSize: 10,
    color: Colors.textTertiary,
    marginTop: 1,
  },
  profileBox: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.5)',
    padding: Spacing.md,
    borderRadius: BorderRadius.md,
    borderWidth: 1,
    borderColor: 'rgba(0, 0, 0, 0.04)',
    gap: Spacing.md,
  },
  avatar: {
    width: 44,
    height: 44,
    borderRadius: BorderRadius.full,
    backgroundColor: Colors.primaryStart,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: {
    color: '#FFFFFF',
    fontSize: FontSize.lg,
    fontWeight: FontWeight.bold,
  },
  profileInfo: {
    flex: 1,
    gap: 4,
  },
  userName: {
    fontSize: FontSize.sm,
    fontWeight: FontWeight.bold,
    color: Colors.textPrimary,
  },
  roleBadge: {
    backgroundColor: Colors.primaryStart + '15',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: BorderRadius.sm,
    alignSelf: 'flex-start',
  },
  roleText: {
    fontSize: 9,
    fontWeight: FontWeight.bold,
    color: Colors.primaryStart,
  },
  menuScroll: {
    flex: 1,
  },
  menuContent: {
    padding: Spacing.lg,
    paddingTop: Spacing.md,
  },
  menuSectionTitle: {
    fontSize: 10,
    fontWeight: FontWeight.bold,
    color: Colors.textTertiary,
    textTransform: 'uppercase',
    letterSpacing: 1,
    marginBottom: Spacing.md,
  },
  menuItem: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: Spacing.md,
    minHeight: 48,
    borderBottomWidth: 1,
    borderColor: 'rgba(0, 0, 0, 0.03)',
  },
  menuItemLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
    flex: 1,
    flexShrink: 1,
  },
  menuIconBg: {
    width: 32,
    height: 32,
    borderRadius: BorderRadius.sm,
    backgroundColor: Colors.primaryStart + '10',
    alignItems: 'center',
    justifyContent: 'center',
  },
  menuItemLabel: {
    fontSize: FontSize.sm,
    fontWeight: FontWeight.semibold,
    color: Colors.textSecondary,
    flexShrink: 1,
  },
  footer: {
    padding: Spacing.lg,
    borderTopWidth: 1,
    borderColor: 'rgba(0, 0, 0, 0.05)',
    gap: Spacing.md,
  },
  logoutBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.sm,
    backgroundColor: Colors.errorLight,
    paddingVertical: 12,
    borderRadius: BorderRadius.md,
    borderWidth: 1,
    borderColor: Colors.error + '20',
  },
  logoutText: {
    color: Colors.error,
    fontSize: FontSize.sm,
    fontWeight: FontWeight.bold,
  },
  versionText: {
    fontSize: 9,
    color: Colors.textMuted,
    textAlign: 'center',
  },
});

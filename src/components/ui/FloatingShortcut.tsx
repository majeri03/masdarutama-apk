import React, { useState, useRef, useEffect } from 'react';
import { View, StyleSheet, TouchableOpacity, Text, Animated, PanResponder, Dimensions, Modal } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Colors, Shadow, FontSize, FontWeight } from '../../constants/theme';
import { navigationRef } from '../../utils/navigation';
import {
  isFloatingShortcutHidden,
  setFloatingShortcutHidden,
  subscribeFloatingShortcutVisibility,
} from '../../utils/floatingShortcut';

const { width, height } = Dimensions.get('window');

export const FloatingShortcut: React.FC = () => {
  const [expanded, setExpanded] = useState(false);
  // Ronde 3 (UI-149): FAB bisa disembunyikan (menu "Sembunyikan") dan
  // dimunculkan lagi dari Pengaturan. Status bertahan sesudah restart.
  const [hidden, setHidden] = useState(false);

  useEffect(() => {
    let alive = true;
    isFloatingShortcutHidden().then((v) => {
      if (alive) setHidden(v);
    });
    const unsub = subscribeFloatingShortcutVisibility(() => {
      isFloatingShortcutHidden().then((v) => {
        if (alive) setHidden(v);
      });
    });
    return () => {
      alive = false;
      unsub();
    };
  }, []);

  const handleHide = async () => {
    setExpanded(false);
    await setFloatingShortcutHidden(true);
  };
  
  // Posisi tombol
  const pan = useRef(new Animated.ValueXY({ x: width - 70, y: height / 2 })).current;

  const panResponder = useRef(
    PanResponder.create({
      onMoveShouldSetPanResponder: (_, gestureState) => {
        // Hanya responsif terhadap drag jika pergerakan cukup jauh (mencegah klik dianggap drag)
        return Math.abs(gestureState.dx) > 5 || Math.abs(gestureState.dy) > 5;
      },
      onPanResponderGrant: () => {
        pan.setOffset({
          x: (pan.x as any)._value,
          y: (pan.y as any)._value
        });
        pan.setValue({ x: 0, y: 0 });
      },
      onPanResponderMove: Animated.event(
        [null, { dx: pan.x, dy: pan.y }],
        { useNativeDriver: false }
      ),
      onPanResponderRelease: () => {
        pan.flattenOffset();
        
        // Snap to nearest edge (kiri atau kanan)
        const currentX = (pan.x as any)._value;
        const currentY = (pan.y as any)._value;
        
        // Batas atas dan bawah
        const boundedY = Math.max(100, Math.min(currentY, height - 150));
        
        // Snap ke kiri atau kanan
        const targetX = currentX > width / 2 ? width - 56 : 0; // 56 is button width, semi-hidden if 0 or width
        
        Animated.spring(pan, {
          toValue: { x: targetX, y: boundedY },
          useNativeDriver: false,
          friction: 6,
          tension: 40
        }).start();
      }
    })
  ).current;

  const toggleExpand = () => setExpanded(!expanded);

  if (hidden) return null;

  // WS-4 (27 Nov 2026): 'POS', 'Products' & 'History' adalah TAB di dalam
  // MainTabNavigator — navigate('POS') langsung dari navigationRef (root
  // stack) TIDAK ditangani navigator mana pun ("not handled by any
  // navigator"), jadi 3 tombol shortcut ini diam saja saat diketuk.
  // Tab HARUS lewat navigate('Main', { screen }) — sama seperti
  // SidebarDrawer.handleNavigate dan navigateToScreen di usePushNotifications.
  // 'Delivery' adalah stack screen, navigate langsung sudah benar.
  const TAB_SCREENS = ['Dashboard', 'POS', 'Products', 'History', 'Reports', 'Settings'];

  const navigateTo = (screen: string) => {
    setExpanded(false);
    if (navigationRef.isReady()) {
      if (TAB_SCREENS.includes(screen)) {
        (navigationRef as any).navigate('Main', { screen });
      } else {
        (navigationRef as any).navigate(screen);
      }
    }
  };

  return (
    <>
      <Animated.View
        style={[
          styles.container,
          {
            transform: [{ translateX: pan.x }, { translateY: pan.y }],
            // Sedikit transparan jika snap di ujung dan tidak sedang dibuka
            opacity: expanded ? 1 : 0.6 
          }
        ]}
        {...panResponder.panHandlers}
      >
        <TouchableOpacity 
          style={styles.mainButton} 
          onPress={toggleExpand} 
          activeOpacity={0.8}
          accessible
          accessibilityRole="button"
          accessibilityLabel="Menu pintas"
        >
          <Ionicons name="apps" size={24} color="#fff" />
        </TouchableOpacity>
      </Animated.View>

      {/* Overlay Modal untuk menu melingkar/grid mirip Assistive Touch */}
      <Modal visible={expanded} transparent animationType="fade" onRequestClose={toggleExpand}>
        <TouchableOpacity style={styles.overlay} activeOpacity={1} onPress={toggleExpand}>
          <View style={styles.menuBox}>
            {/* Row 1 */}
            <View style={styles.menuRow}>
              <TouchableOpacity style={styles.menuItem} onPress={() => navigateTo('POS')} accessible accessibilityRole="button" accessibilityLabel="Kasir">
                <View style={[styles.iconCircle, { backgroundColor: Colors.primary /* WS-9: merah merek, dulu ungu #6C63FF */ }]}><Ionicons name="calculator" size={24} color="#fff" /></View>
                <Text style={styles.menuText}>Kasir</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.menuItem} onPress={() => navigateTo('Products')} accessible accessibilityRole="button" accessibilityLabel="Produk">
                <View style={styles.iconCircle}><Ionicons name="cube" size={24} color="#fff" /></View>
                <Text style={styles.menuText}>Produk</Text>
              </TouchableOpacity>
            </View>
            
            {/* Row 2 */}
            <View style={styles.menuRow}>
              <TouchableOpacity style={styles.menuItem} onPress={() => navigateTo('History')} accessible accessibilityRole="button" accessibilityLabel="Riwayat">
                <View style={styles.iconCircle}><Ionicons name="receipt" size={24} color="#fff" /></View>
                <Text style={styles.menuText}>Riwayat</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.menuItem} onPress={() => navigateTo('Delivery')} accessible accessibilityRole="button" accessibilityLabel="Surat Jalan">
                <View style={styles.iconCircle}><Ionicons name="paper-plane" size={24} color="#fff" /></View>
                <Text style={styles.menuText}>Surat Jalan</Text>
              </TouchableOpacity>
            </View>

            {/* Row 3 — Ronde 3 (UI-149): sembunyikan FAB bila menutupi
                tombol; munculkan lagi dari Pengaturan > Lainnya. */}
            <View style={styles.menuRow}>
              <TouchableOpacity style={styles.menuItem} onPress={handleHide} accessible accessibilityRole="button" accessibilityLabel="Sembunyikan tombol pintas">
                <View style={[styles.iconCircle, { backgroundColor: Colors.textTertiary }]}><Ionicons name="eye-off" size={24} color="#fff" /></View>
                <Text style={styles.menuText}>Sembunyikan</Text>
              </TouchableOpacity>
            </View>
          </View>
        </TouchableOpacity>
      </Modal>
    </>
  );
};

const styles = StyleSheet.create({
  container: {
    position: 'absolute',
    top: 0,
    left: 0,
    zIndex: 9999,
  },
  mainButton: {
    width: 50,
    height: 50,
    borderRadius: 12, // Kotak persegi empat bersudut melengkung sesuai request
    backgroundColor: Colors.textPrimary, // Gelap biar mirip assistive touch
    justifyContent: 'center',
    alignItems: 'center',
    ...Shadow.lg,
    borderWidth: 2,
    borderColor: 'rgba(255,255,255,0.2)'
  },
  overlay: {
    flex: 1,
    backgroundColor: Colors.overlay, // WS-4: samakan dengan dim modal lain (0.60, dulu 0.40)
    justifyContent: 'center',
    alignItems: 'center',
  },
  menuBox: {
    width: 260,
    height: 260,
    backgroundColor: Colors.surface,
    borderRadius: 30,
    padding: 20,
    justifyContent: 'center',
    gap: 24,
    ...Shadow.lg,
  },
  menuRow: {
    flexDirection: 'row',
    justifyContent: 'space-around',
    alignItems: 'center',
  },
  menuItem: {
    alignItems: 'center',
    gap: 8,
    width: 80,
  },
  iconCircle: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: Colors.textSecondary,
    justifyContent: 'center',
    alignItems: 'center',
    ...Shadow.md,
  },
  menuText: {
    fontSize: FontSize.xs,
    fontWeight: FontWeight.bold,
    color: Colors.textPrimary,
  }
});

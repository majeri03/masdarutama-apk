import React, { useState, useEffect, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  FlatList,
  TextInput,
  TouchableOpacity,
  ScrollView,
  ActivityIndicator,
  Modal,
  Alert,
  Switch,
  Image,
  RefreshControl,
  KeyboardAvoidingView,
  Platform,
  useWindowDimensions,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRoute } from '@react-navigation/native';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { AppToast } from '../utils/toast';
import { parseQuantity } from '../utils/moneyInput';
import { mergeUniqueById } from '../utils/list';

import { Ionicons } from '@expo/vector-icons';
import * as ImagePicker from 'expo-image-picker';
import * as ImageManipulator from 'expo-image-manipulator';
import { productService } from '../services/product.service';
import { masterService } from '../services/master.service';
import { useAuthStore } from '../stores/auth.store';
import { Colors, BorderRadius, Spacing, FontSize, FontWeight, Shadow } from '../constants/theme';
import { GlassCard, GradientButton } from '../components/ui';
import type { Product, Category, Unit, SubCategory } from '../types';

/**
 * Ronde 3 (F-16): gambar produk yang gagal dimuat (URL mati / R2
 * bermasalah / offline) sebelumnya tampil kotak kosong. Komponen ini
 * menampilkan ikon pengganti supaya kasir tahu ini gambar rusak, bukan
 * produk tanpa foto.
 */
const ProductImage: React.FC<{
  uri: string | null;
  style: any;
  resizeMode?: 'cover' | 'contain' | 'stretch' | 'center';
  iconSize?: number;
}> = ({ uri, style, resizeMode = 'cover', iconSize = 24 }) => {
  const [failed, setFailed] = useState(false);
  if (!uri || failed) {
    return (
      <View style={[style, { alignItems: 'center', justifyContent: 'center', backgroundColor: Colors.surfaceLight }]}>
        <Ionicons name="image-outline" size={iconSize} color={Colors.textTertiary} />
      </View>
    );
  }
  return <Image source={{ uri }} style={style} resizeMode={resizeMode} onError={() => setFailed(true)} />;
};

export const ProductsScreen: React.FC = () => {
  const { isAdmin } = useAuthStore();
  const route = useRoute<any>();
  // UI fix (9 Des 2026): pakai useWindowDimensions supaya layout ikut
  // rotasi/resize, bukan ukuran statis saat layar pertama dibuka.
  const { height: screenHeight } = useWindowDimensions();
  const [products, setProducts] = useState<Product[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [units, setUnits] = useState<Unit[]>([]);
  const [selectedCategory, setSelectedCategory] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [loading, setLoading] = useState(true);
  // UI fix (9 Des 2026): loadError menandai daftar gagal dimuat, supaya
  // layar menampilkan pesan gagal + tombol Coba Lagi, bukan daftar kosong.
  const [loadError, setLoadError] = useState(false);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [loadingMore, setLoadingMore] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  const onRefresh = async () => {
    setRefreshing(true);
    setPage(1);
    await Promise.all([
      loadInitialData(),
      loadProducts(searchQuery, selectedCategory as any, 1, true),
    ]);
    setRefreshing(false);
  };

  // Detail Modal State
  const [selectedProduct, setSelectedProduct] = useState<Product | null>(null);
  const [showDetailModal, setShowDetailModal] = useState(false);

  // Form Modal State (Create / Edit)
  const [showFormModal, setShowFormModal] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const [editingProductId, setEditingProductId] = useState('');
  const [savingProduct, setSavingProduct] = useState(false);

  // Form Fields
  const [formName, setFormName] = useState('');
  const [formBarcode, setFormBarcode] = useState('');
  const [formCategory, setFormCategory] = useState('');
  const [formSubCategory, setFormSubCategory] = useState('');
  const [formDescription, setFormDescription] = useState('');
  const [formMinStock, setFormMinStock] = useState('0');
  const [formIsActive, setFormIsActive] = useState(true);
  const [formImageUrl, setFormImageUrl] = useState<string | null>(null);
  const [uploadingImage, setUploadingImage] = useState(false);

  // Scanner States
  const [showScanner, setShowScanner] = useState(false);
  const [permission, requestPermission] = useCameraPermissions();

  const openScanner = () => {
    if (!permission) {
      requestPermission();
    } else if (!permission.granted) {
      AppToast.error('Izin Kamera', 'Aplikasi membutuhkan izin untuk menggunakan kamera.');
      requestPermission();
      return;
    }
    setShowScanner(true);
  };

  const handleBarcodeScanned = ({ type, data }: { type: string; data: string }) => {
    setFormBarcode(data);
    setShowScanner(false);
  };

  // Add Category Modal State
  const [showAddCategoryModal, setShowAddCategoryModal] = useState(false);
  const [newCategoryName, setNewCategoryName] = useState('');
  const [newCategoryDesc, setNewCategoryDesc] = useState('');
  const [savingCategory, setSavingCategory] = useState(false);

  // Add SubCategory Modal State
  const [showAddSubCategoryModal, setShowAddSubCategoryModal] = useState(false);
  const [newSubCategoryName, setNewSubCategoryName] = useState('');
  const [newSubCategoryDesc, setNewSubCategoryDesc] = useState('');
  const [savingSubCategory, setSavingSubCategory] = useState(false);

  // Add Unit Master State
  const [showAddUnitMasterModal, setShowAddUnitMasterModal] = useState(false);
  const [newUnitName, setNewUnitName] = useState('');
  const [newUnitSymbol, setNewUnitSymbol] = useState('');
  const [savingUnit, setSavingUnit] = useState(false);

  // Units in Form State
  const [formProductUnits, setFormProductUnits] = useState<{
    unitId: string;
    conversionValue: number;
    buyPrice: number;
    sellPrice: number;
    isPrimary: boolean;
  }[]>([]);

  // Add Unit Form State (temp)
  const [showAddUnitForm, setShowAddUnitForm] = useState(false);
  // Ronde 3 (F-02): unit yang sedang diedit — unit TIDAK dihapus dari
  // daftar selama diedit; batal tidak lagi menghilangkan unit.
  const [editingUnitId, setEditingUnitId] = useState<string | null>(null);
  const [tempUnitId, setTempUnitId] = useState('');
  const [tempConversion, setTempConversion] = useState('1');
  const [tempBuyPrice, setTempBuyPrice] = useState('0');
  const [tempSellPrice, setTempSellPrice] = useState('0');
  const [tempIsPrimary, setTempIsPrimary] = useState(false);

  const loadInitialData = async () => {
    try {
      const [catRes, unitRes] = await Promise.all([
        productService.getCategories(),
        masterService.getUnits(),
      ]);
      if (catRes.success && catRes.data) {
        setCategories(catRes.data);
      }
      if (unitRes.success && unitRes.data?.units) {
        setUnits(unitRes.data.units);
      }
    } catch (e) {
      console.warn('[PRODUCTS] Error fetching initial data:', e);
    }
  };

  const loadProducts = async (search = '', catId = null, pageNum = 1, resetList = true) => {
    if (pageNum === 1) {
      setLoading(true);
      setLoadError(false);
    } else {
      setLoadingMore(true);
    }
    try {
      const res = await productService.getProducts({
        search: search || undefined,
        categoryId: catId || undefined,
        page: pageNum,
        limit: 15,
      });
      if (res.success && res.data) {
        const fetchedProducts = res.data.products;
        if (resetList || pageNum === 1) {
          setProducts(fetchedProducts);
        } else {
          setProducts((prev) => mergeUniqueById(prev, fetchedProducts));
        }
        if (res.data.pagination) {
          setTotalPages(res.data.pagination.totalPages || 1);
        }
      } else if (pageNum === 1) {
        // Respons gagal (bukan exception): tandai supaya tampil pesan gagal.
        setLoadError(true);
      }
    } catch (e) {
      console.warn('[PRODUCTS] Error fetching products:', e);
      // Gagal muat halaman pertama: tampilkan pesan gagal, bukan daftar kosong.
      // Gagal muat halaman berikutnya: daftar lama tetap tampil.
      if (pageNum === 1) {
        setLoadError(true);
      }
    } finally {
      setLoading(false);
      setLoadingMore(false);
    }
  };

  useEffect(() => {
    loadInitialData();
    loadProducts();
  }, []);

  // QA fix m-24: pencarian di-debounce 300ms supaya tidak memanggil API
  // di setiap ketikan.
  const searchDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    return () => {
      if (searchDebounceRef.current) clearTimeout(searchDebounceRef.current);
    };
  }, []);

  const handleSearch = (text: string) => {
    setSearchQuery(text);
    setPage(1);
    if (searchDebounceRef.current) clearTimeout(searchDebounceRef.current);
    searchDebounceRef.current = setTimeout(() => {
      loadProducts(text, selectedCategory as any, 1, true);
    }, 300);
  };

  const handleCategorySelect = (catId: string | null) => {
    setSelectedCategory(catId);
    setPage(1);
    loadProducts(searchQuery, catId as any, 1, true);
  };

  const loadMore = () => {
    if (!loadingMore && page < totalPages) {
      const nextPage = page + 1;
      setPage(nextPage);
      loadProducts(searchQuery, selectedCategory as any, nextPage, false);
    }
  };

  // UI fix (9 Des 2026): muat ulang daftar dari awal (dipakai tombol Coba Lagi).
  const handleRetryLoad = () => {
    setPage(1);
    loadInitialData();
    loadProducts(searchQuery, selectedCategory as any, 1, true);
  };

  // UI fix (9 Des 2026): isi daftar saat kosong — gagal muat, tidak ada
  // hasil filter/pencarian, atau memang belum ada produk sama sekali.
  const renderEmptyList = () => {
    if (loadError) {
      return (
        <View style={styles.emptyBox}>
          <Ionicons name="cloud-offline-outline" size={48} color={Colors.textTertiary} />
          <Text style={styles.emptyTitle}>Gagal memuat produk</Text>
          <Text style={styles.emptyDesc}>Periksa koneksi internet, lalu coba lagi.</Text>
          <GradientButton
            title="Coba Lagi"
            onPress={handleRetryLoad}
            size="sm"
            style={{ marginTop: Spacing.sm }}
          />
        </View>
      );
    }
    const hasFilter = searchQuery.trim() !== '' || selectedCategory !== null;
    return (
      <View style={styles.emptyBox}>
        <Ionicons name="cube-outline" size={48} color={Colors.textTertiary} />
        <Text style={styles.emptyTitle}>
          {hasFilter ? 'Produk tidak ditemukan' : 'Belum ada produk'}
        </Text>
        <Text style={styles.emptyDesc}>
          {hasFilter
            ? 'Tidak ada produk sesuai pencarian atau kategori yang dipilih.'
            : 'Produk yang sudah dibuat akan tampil di sini.'}
        </Text>
      </View>
    );
  };

  const handleViewDetail = (product: Product) => {
    setSelectedProduct(product);
    setShowDetailModal(true);
  };

  // WS-2 (25 Nov 2026): deep-link dari notifikasi stok rendah. Dulu layar
  // ini TIDAK membaca route.params sama sekali — notifikasi stok rendah hanya
  // membuka daftar produk umum, pengguna harus mencari sendiri produknya.
  // Sekarang: kalau params membawa productId (dikirim server LOW_STOCK sejak
  // patch web WS-2, atau polling saat hanya 1 produk rendah), langsung buka
  // modal detail produk itu. Kalau hanya ada nama/pencarian, filter daftar
  // dengan nama itu. Dijaga ref supaya tidak terbuka ulang setiap kali tab
  // Products difokuskan kembali (params tab bertahan di navigator).
  const handledProductNavRef = useRef<string>('');
  useEffect(() => {
    const productId = route.params?.productId as string | undefined;
    const search = route.params?.search as string | undefined;
    const productName = route.params?.productName as string | undefined;
    if (productId) {
      if (handledProductNavRef.current === `id:${productId}`) return;
      handledProductNavRef.current = `id:${productId}`;
      (async () => {
        try {
          const res = await productService.getProductById(productId);
          if (res.success && res.data) {
            handleViewDetail(res.data);
          } else {
            // Produk tidak ketemu (mis. sudah dihapus): jatuh ke daftar.
            console.warn('[PRODUCTS] Produk notifikasi tidak ditemukan:', productId);
          }
        } catch (e) {
          console.warn('[PRODUCTS] Gagal membuka produk dari notifikasi:', e);
        }
      })();
    } else if (search || productName) {
      const q = search || productName || '';
      if (handledProductNavRef.current === `q:${q}`) return;
      handledProductNavRef.current = `q:${q}`;
      setSearchQuery(q);
      setPage(1);
      loadProducts(q, selectedCategory as any, 1, true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [route.params?.productId, route.params?.search, route.params?.productName]);

  // Open Form for Adding New Product
  const handleOpenAddForm = () => {
    setIsEditing(false);
    setEditingProductId('');
    setFormName('');
    setFormBarcode('');
    setFormCategory(categories[0]?.id || '');
    setFormSubCategory('');
    setFormDescription('');
    setFormMinStock('0');
    setFormIsActive(true);
    setFormProductUnits([]);
    setFormImageUrl(null);
    setShowFormModal(true);
  };

  // Open Form for Editing Product
  const handleOpenEditForm = (product: Product) => {
    setIsEditing(true);
    setEditingProductId(product.id);
    setFormName(product.name);
    setFormBarcode(product.barcode || '');
    setFormCategory(product.categoryId);
    setFormSubCategory(product.subCategoryId || '');
    setFormDescription(product.description || '');
    setFormMinStock(String(product.minStock));
    setFormIsActive(product.isActive);
    setFormImageUrl(product.productImages && product.productImages.length > 0 ? product.productImages[0].imageUrl : null);

    // Map units to match form format
    const mappedUnits = (product.productUnits || []).map((pu) => ({
      unitId: pu.unitId,
      conversionValue: pu.conversionValue,
      buyPrice: pu.buyPrice,
      sellPrice: pu.sellPrice,
      isPrimary: pu.isPrimary,
    }));
    setFormProductUnits(mappedUnits);

    setShowDetailModal(false);
    setShowFormModal(true);
  };

  // Delete Product
  const handleDeleteProduct = (product: Product) => {
    Alert.alert(
      'Konfirmasi Hapus',
      `Apakah Anda yakin ingin menghapus produk "${product.name}"?`,
      [
        { text: 'Batal', style: 'cancel' },
        {
          text: 'Hapus',
          style: 'destructive',
          onPress: async () => {
            try {
              const res = await productService.deleteProduct(product.id);
              if (res.success) {
                Alert.alert('Sukses', `Produk "${product.name}" berhasil dihapus.`);
                setShowDetailModal(false);
                setSelectedProduct(null);
                loadProducts(searchQuery, selectedCategory as any);
              } else {
                AppToast.error('Gagal', res.error || 'Gagal menghapus produk.');
              }
            } catch (e) {
              AppToast.error('Error', 'Terjadi kesalahan sistem.');
            }
          },
        },
      ]
    );
  };

  // Add Unit to Form list
  const handleConversionChange = (val: string) => {
    setTempConversion(val);
    const conv = Number(val);
    if (!isNaN(conv) && conv > 0) {
      // Find primary unit
      const primary = formProductUnits.find(u => u.isPrimary);
      if (primary) {
        setTempBuyPrice((primary.buyPrice * conv).toString());
        setTempSellPrice((primary.sellPrice * conv).toString());
      }
    }
  };

  const handleAddUnitToForm = () => {
    if (!tempUnitId) {
      AppToast.error('Peringatan', 'Silakan pilih satuan.');
      return;
    }
    const conv = Number(tempConversion);
    const buy = Number(tempBuyPrice);
    const sell = Number(tempSellPrice);

    if (isNaN(conv) || conv < 1) {
      AppToast.error('Peringatan', 'Nilai konversi minimal 1.');
      return;
    }
    if (isNaN(buy) || buy < 0 || isNaN(sell) || sell < 0) {
      AppToast.error('Peringatan', 'Harga tidak boleh negatif.');
      return;
    }
    if (sell < buy) {
      AppToast.error('Peringatan', 'Harga jual tidak boleh lebih kecil dari harga beli.');
      return;
    }

    // Check duplicate (unit yang sedang diedit dikecualikan — dirinya
    // sendiri bukan duplikat).
    if (formProductUnits.some((pu) => pu.unitId === tempUnitId && pu.unitId !== editingUnitId)) {
      AppToast.error('Peringatan', 'Satuan ini sudah ditambahkan.');
      return;
    }

    let updatedUnits = [...formProductUnits];

    // Ronde 3 (F-02): mode edit — buang versi lama unit ini dulu, lalu
    // tambah versi baru (posisi bisa pindah ke akhir, isi tetap utuh).
    if (editingUnitId) {
      updatedUnits = updatedUnits.filter((u) => u.unitId !== editingUnitId);
    }

    // If this is primary, clear previous primary flags
    if (tempIsPrimary) {
      updatedUnits = updatedUnits.map((u) => ({ ...u, isPrimary: false }));
    }

    updatedUnits.push({
      unitId: tempUnitId,
      conversionValue: tempIsPrimary ? 1 : conv, // primary unit must have conversion value = 1
      buyPrice: buy,
      sellPrice: sell,
      isPrimary: tempIsPrimary,
    });

    setFormProductUnits(updatedUnits);
    setShowAddUnitForm(false);
    setEditingUnitId(null);
    setTempUnitId('');
    setTempConversion('1');
    setTempBuyPrice('0');
    setTempSellPrice('0');
    setTempIsPrimary(false);
  };

  const handleRemoveUnitFromForm = (unitId: string) => {
    setFormProductUnits(formProductUnits.filter((u) => u.unitId !== unitId));
  };

  const handleEditUnitInForm = (unitId: string) => {
    const unitToEdit = formProductUnits.find(u => u.unitId === unitId);
    if (unitToEdit) {
      setTempUnitId(unitToEdit.unitId);
      setTempConversion(String(unitToEdit.conversionValue));
      setTempBuyPrice(String(unitToEdit.buyPrice));
      setTempSellPrice(String(unitToEdit.sellPrice));
      setTempIsPrimary(unitToEdit.isPrimary);
      // Ronde 3 (F-02): unit TIDAK dihapus dari daftar saat dibuka
      // untuk diedit — sebelumnya Batal di form ini menghapus unit
      // secara diam-diam. Batal sekarang aman: daftar tidak berubah.
      setEditingUnitId(unitId);
      setShowAddUnitForm(true);
    }
  };

  // Select Image Source (Camera / Gallery)
  const handleSelectImageSource = () => {
    Alert.alert(
      'Foto Produk',
      'Pilih sumber foto produk:',
      [
        { text: 'Batal', style: 'cancel' },
        { text: 'Kamera (Ambil Foto)', onPress: () => handleImageSource('camera') },
        { text: 'Galeri (Pilih Foto)', onPress: () => handleImageSource('gallery') },
      ]
    );
  };

  // Image capture & compression logic
  const handleImageSource = async (source: 'camera' | 'gallery') => {
    try {
      let status;
      if (source === 'camera') {
        const res = await ImagePicker.requestCameraPermissionsAsync();
        status = res.status;
      } else {
        const res = await ImagePicker.requestMediaLibraryPermissionsAsync();
        status = res.status;
      }

      if (status !== 'granted') {
        AppToast.error('Izin Ditolak', 'Aplikasi memerlukan izin untuk mengakses gambar.');
        return;
      }

      const options: ImagePicker.ImagePickerOptions = {
        mediaTypes: ImagePicker.MediaTypeOptions.Images,
        allowsEditing: true,
        aspect: [1, 1],
        quality: 0.1,
      };

      const result = source === 'camera'
        ? await ImagePicker.launchCameraAsync(options)
        : await ImagePicker.launchImageLibraryAsync(options);

      if (result.canceled || !result.assets || result.assets.length === 0) {
        return;
      }

      const rawUri = result.assets[0].uri;

      setUploadingImage(true);
      // Compress & Resize using ImageManipulator (Aiming for 1-5KB, highly optimized)
      const manipulated = await ImageManipulator.manipulateAsync(
        rawUri,
        [{ resize: { width: 150 } }],
        { compress: 0.1, format: ImageManipulator.SaveFormat.JPEG }
      );

      const uploadRes = await productService.uploadImage(manipulated.uri);
      if (uploadRes.success && uploadRes.data?.url) {
        setFormImageUrl(uploadRes.data.url);
      } else {
        AppToast.error('Gagal', uploadRes.error || 'Gagal mengunggah foto produk');
      }
    } catch (e) {
      console.warn('[IMAGE_UPLOAD_ERROR]', e);
      AppToast.error('Error', 'Gagal memproses gambar');
    } finally {
      setUploadingImage(false);
    }
  };

  const handleRemoveImage = () => {
    setFormImageUrl(null);
  };

  // Create Category helper
  const handleCreateCategory = async () => {
    // Ronde 3 (M-12): guard di fungsi, bukan hanya prop disabled —
    // dua ketukan cepat sebelum re-render tidak boleh menjalankan
    // handler 2x (bisa bikin data master ganda).
    if (savingCategory) return;
    if (!newCategoryName.trim()) {
      AppToast.error('Peringatan', 'Nama kategori wajib diisi.');
      return;
    }
    setSavingCategory(true);
    try {
      const res = await masterService.createCategory({
        name: newCategoryName.trim(),
        description: newCategoryDesc.trim() || null,
      });
      if (res.success && res.data) {
        Alert.alert('Sukses', `Kategori "${res.data.name}" berhasil dibuat!`);
        setShowAddCategoryModal(false);
        setNewCategoryName('');
        setNewCategoryDesc('');

        // Reload initial data
        const catRes = await productService.getCategories();
        if (catRes.success && catRes.data) {
          setCategories(catRes.data);
          // Auto select new category
          setFormCategory(res.data.id);
        }
      } else {
        AppToast.error('Gagal', res.error || 'Gagal membuat kategori.');
      }
    } catch (e) {
      AppToast.error('Error', 'Terjadi kesalahan sistem.');
    } finally {
      setSavingCategory(false);
    }
  };

  // Create Sub-Category helper
  const handleCreateSubCategory = async () => {
    // Ronde 3 (M-12): guard di fungsi, bukan hanya prop disabled —
    // dua ketukan cepat sebelum re-render tidak boleh menjalankan
    // handler 2x (bisa bikin data master ganda).
    if (savingSubCategory) return;
    if (!newSubCategoryName.trim()) {
      AppToast.error('Peringatan', 'Nama sub-kategori wajib diisi.');
      return;
    }
    if (!formCategory) {
      AppToast.error('Peringatan', 'Pilih kategori utama terlebih dahulu.');
      return;
    }
    setSavingSubCategory(true);
    try {
      const res = await masterService.createSubCategory({
        name: newSubCategoryName.trim(),
        categoryId: formCategory,
      });
      if (res.success && res.data) {
        Alert.alert('Sukses', `Sub-kategori "${res.data.name}" berhasil dibuat!`);
        setShowAddSubCategoryModal(false);
        setNewSubCategoryName('');

        // Reload initial data
        const catRes = await productService.getCategories();
        if (catRes.success && catRes.data) {
          setCategories(catRes.data);
          // Auto select new subcategory
          setFormSubCategory(res.data.id);
        }
      } else {
        AppToast.error('Gagal', res.error || 'Gagal membuat sub-kategori.');
      }
    } catch (e) {
      AppToast.error('Error', 'Terjadi kesalahan sistem.');
    } finally {
      setSavingSubCategory(false);
    }
  };

  // Create Unit Master helper
  const handleCreateUnitMaster = async () => {
    // Ronde 3 (M-12): guard di fungsi, bukan hanya prop disabled —
    // dua ketukan cepat sebelum re-render tidak boleh menjalankan
    // handler 2x (bisa bikin data master ganda).
    if (savingUnit) return;
    if (!newUnitName.trim()) {
      AppToast.error('Peringatan', 'Nama satuan wajib diisi.');
      return;
    }
    setSavingUnit(true);
    try {
      const res = await masterService.createUnit({
        name: newUnitName.trim(),
        symbol: newUnitSymbol.trim() || undefined,
      });
      if (res.success && res.data) {
        Alert.alert('Sukses', `Satuan "${res.data.name}" berhasil dibuat!`);
        setShowAddUnitMasterModal(false);
        setNewUnitName('');
        setNewUnitSymbol('');
        
        // Reload units
        const unitRes = await masterService.getUnits();
        if (unitRes.success && unitRes.data?.units) {
          setUnits(unitRes.data.units);
          setTempUnitId(res.data.id);
        }
      } else {
        AppToast.error('Gagal', res.error || 'Gagal membuat satuan.');
      }
    } catch (e) {
      AppToast.error('Error', 'Terjadi kesalahan sistem.');
    } finally {
      setSavingUnit(false);
    }
  };

  // Form Submit
  const handleFormSubmit = async () => {
    // Ronde 3 (M-12): guard di fungsi, bukan hanya prop disabled —
    // dua ketukan cepat sebelum re-render tidak boleh menjalankan
    // handler 2x (bisa bikin data master ganda).
    if (savingProduct) return;
    if (!formName.trim()) {
      AppToast.error('Peringatan', 'Nama produk wajib diisi.');
      return;
    }
    if (!formCategory) {
      AppToast.error('Peringatan', 'Kategori produk wajib dipilih.');
      return;
    }
    if (formProductUnits.length === 0) {
      AppToast.error('Peringatan', 'Minimal harus menentukan 1 satuan penjualan.');
      return;
    }

    // Check primary unit requirements
    const primaryUnits = formProductUnits.filter((u) => u.isPrimary);
    if (primaryUnits.length !== 1) {
      AppToast.error('Peringatan', 'Harus menentukan tepat 1 satuan utama (primary).');
      return;
    }
    if (primaryUnits[0].conversionValue !== 1) {
      AppToast.error('Peringatan', 'Satuan utama harus memiliki nilai konversi = 1.');
      return;
    }

    // Ronde 3 (F-03): stok minimum harus angka bulat >= 0. Sebelumnya
    // Number('abc') || 0 = 0 dan -5 lolos diam-diam (disimpan sebagai
    // -5 / 0 tanpa pesan). Kosong tetap berarti 0.
    let minStockNum = 0;
    if (formMinStock.trim() !== '') {
      const parsed = parseQuantity(formMinStock);
      if (parsed === null || parsed < 0 || !Number.isInteger(parsed)) {
        AppToast.error('Peringatan', 'Stok minimum harus angka bulat minimal 0.');
        return;
      }
      minStockNum = parsed;
    }

    const payload = {
      name: formName.trim(),
      barcode: formBarcode.trim() || null,
      categoryId: formCategory,
      subCategoryId: formSubCategory || null,
      description: formDescription.trim() || null,
      minStock: minStockNum,
      isActive: formIsActive,
      units: formProductUnits,
      images: formImageUrl ? [{ imageUrl: formImageUrl, isPrimary: true }] : [],
    };

    setSavingProduct(true);
    try {
      let res;
      if (isEditing) {
        res = await productService.updateProduct(editingProductId, payload as any);
      } else {
        res = await productService.createProduct(payload as any);
      }

      if (res.success) {
        AppToast.success('Sukses', isEditing ? 'Produk berhasil diperbarui!' : 'Produk berhasil dibuat!');
        setShowFormModal(false);
        loadProducts(searchQuery, selectedCategory as any);
      } else {
        AppToast.error('Gagal', res.error || 'Gagal menyimpan produk.');
      }
    } catch (e) {
      AppToast.error('Error', 'Terjadi kesalahan sistem.');
    } finally {
      setSavingProduct(false);
    }
  };

  return (
    <View style={styles.container}>
      {/* Search and Category Header */}
      <View style={styles.header}>
        <View style={styles.searchWrapper}>
          <Ionicons name="search-outline" size={20} color={Colors.textTertiary} />
          <TextInput
            style={styles.searchInput}
            placeholder="Cari nama produk / kode..."
            placeholderTextColor={Colors.textTertiary}
            value={searchQuery}
            onChangeText={handleSearch}
            returnKeyType="search"
            accessibilityLabel="Cari produk"
            accessibilityHint="Ketik nama produk atau kode, daftar tersaring otomatis"
          />
          {searchQuery !== '' && (
            <TouchableOpacity
              onPress={() => handleSearch('')}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              accessibilityLabel="Hapus pencarian"
              accessibilityRole="button"
            >
              <Ionicons name="close-circle" size={20} color={Colors.textTertiary} />
            </TouchableOpacity>
          )}
          {isAdmin() && (
            <TouchableOpacity
              style={styles.addIconBtn}
              onPress={handleOpenAddForm}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              accessibilityLabel="Tambah produk"
              accessibilityRole="button"
            >
              <Ionicons name="add-circle" size={28} color={Colors.primaryStart} />
            </TouchableOpacity>
          )}
        </View>

        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.categoriesScroll}
        >
          <TouchableOpacity
            style={[
              styles.categoryBadge,
              selectedCategory === null && styles.categoryBadgeActive,
            ]}
            onPress={() => handleCategorySelect(null)}
          >
            <Text
              style={[
                styles.categoryText,
                selectedCategory === null && styles.categoryTextActive,
              ]}
            >
              Semua
            </Text>
          </TouchableOpacity>
          {categories.map((cat) => (
            <TouchableOpacity
              key={cat.id}
              style={[
                styles.categoryBadge,
                selectedCategory === cat.id && styles.categoryBadgeActive,
              ]}
              onPress={() => handleCategorySelect(cat.id)}
            >
              <Text
                style={[
                  styles.categoryText,
                  selectedCategory === cat.id && styles.categoryTextActive,
                ]}
              >
                {cat.name}
              </Text>
            </TouchableOpacity>
          ))}
        </ScrollView>
      </View>

      {/* Products list */}
      {loading ? (
        <View style={styles.loadingBox}>
          <ActivityIndicator size="large" color={Colors.primary} />
        </View>
      ) : (
        <FlatList
          data={products}
          keyExtractor={(item) => item.id}
          contentContainerStyle={styles.listContainer}
          renderItem={({ item }) => {
            const primaryUnit = item.productUnits?.find((pu) => pu.isPrimary) || item.productUnits?.[0];
            const isLowStock = item.currentStock <= item.minStock;
            const imageUrl = item.productImages && item.productImages.length > 0 ? item.productImages[0].imageUrl : null;

            return (
              <TouchableOpacity
                onPress={() => handleViewDetail(item)}
                accessibilityLabel={`Lihat detail ${item.name}`}
                accessibilityRole="button"
              >
                <GlassCard padding={16} blur={false} style={styles.productCard}>
                  <View style={styles.cardHeader}>
                    <View style={styles.cardHeaderLeft}>
                      <View style={styles.iconBg}>
                        {imageUrl ? (
                          <ProductImage
                            uri={imageUrl}
                            style={{ width: 40, height: 40, borderRadius: BorderRadius.md }}
                            iconSize={20}
                          />
                        ) : (
                          <Ionicons name="cube-outline" size={24} color="#FFFFFF" />
                        )}
                      </View>
                      {/* UI fix (9 Des 2026): bungkus teks supaya nama/kode
                          menyusut dan terpotong rapi di layar 360px, bukan
                          mendorong badge status keluar layar. */}
                      <View style={styles.cardTextWrap}>
                        <Text style={styles.productName} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8}>{item.name}</Text>
                        <Text style={styles.productCode} numberOfLines={1}>{item.code}</Text>
                      </View>
                    </View>
                    {/* WS-3 (paket ke-5): JANGAN pakai StatusBadge di sini — komponen itu
                        hanya mengenal RECEIVED='Diterima' / CANCELLED='Dibatalkan'
                        (status penjualan), jadi produk aktif tampil 'Diterima' dan
                        produk nonaktif tampil 'Dibatalkan'. Badge kecil khusus produk: */}
                    <View style={[styles.activeBadge, item.isActive ? styles.activeBadgeOn : styles.activeBadgeOff]}>
                      <Text style={[styles.activeBadgeText, item.isActive ? styles.activeBadgeTextOn : styles.activeBadgeTextOff]}>
                        {item.isActive ? 'Aktif' : 'Nonaktif'}
                      </Text>
                    </View>
                  </View>

                  <View style={styles.cardInfoRow}>
                    <View style={{ flex: 1, flexShrink: 1, minWidth: 0 }}>
                      <Text style={styles.infoLabel}>Harga Jual</Text>
                      <Text style={styles.infoValue} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8}>
                        Rp {primaryUnit ? primaryUnit.sellPrice.toLocaleString('id-ID') : '0'}
                        <Text style={styles.unitText}>/{primaryUnit?.unit?.name || 'unit'}</Text>
                      </Text>
                    </View>
                    <View style={[styles.alignRight, { flexShrink: 0 }]}>
                      <Text style={styles.infoLabel}>Stok Saat Ini</Text>
                      <Text style={[styles.infoValue, isLowStock && { color: Colors.error }]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8}>
                        {item.currentStock} {primaryUnit?.unit?.name || 'unit'}
                      </Text>
                    </View>
                  </View>
                </GlassCard>
              </TouchableOpacity>
            );
          }}
          onEndReached={loadMore}
          onEndReachedThreshold={0.3}
          
          // Optimasi FlatList
          removeClippedSubviews={true}
          initialNumToRender={10}
          maxToRenderPerBatch={5}
          windowSize={5}

          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={onRefresh}
              tintColor={Colors.primaryStart}
            />
          }
          ListEmptyComponent={renderEmptyList}
          ListFooterComponent={
            loadingMore ? (
              <ActivityIndicator size="small" color={Colors.primary} style={{ padding: 16 }} />
            ) : null
          }
        />
      )}

      {/* --- DETAIL MODAL --- */}
      <Modal
        visible={showDetailModal}
        transparent
        animationType="slide"
        onRequestClose={() => {
          setShowDetailModal(false);
          setSelectedProduct(null);
        }}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.detailModal}>
            {/* Header — fixed at top */}
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Detail Produk</Text>
              <TouchableOpacity
                onPress={() => setShowDetailModal(false)}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                accessibilityLabel="Tutup detail produk"
                accessibilityRole="button"
              >
                <Ionicons name="close-circle-outline" size={24} color={Colors.textSecondary} />
              </TouchableOpacity>
            </View>

            {/* Scrollable content */}
            {selectedProduct && (
              <ScrollView
                style={{ maxHeight: screenHeight * 0.5 }}
                contentContainerStyle={styles.modalContent}
                showsVerticalScrollIndicator={true}
                bounces={true}
                nestedScrollEnabled={true}
              >
                {(() => {
                  const imgUrl = selectedProduct.productImages && selectedProduct.productImages.length > 0
                    ? selectedProduct.productImages[0].imageUrl
                    : null;
                  if (!imgUrl) return null;
                  return (
                    <ProductImage
                      uri={imgUrl}
                      style={{
                        width: '100%',
                        height: 200,
                        borderRadius: BorderRadius.md,
                        marginBottom: Spacing.md,
                        backgroundColor: Colors.surfaceLight,
                      }}
                      resizeMode="cover"
                    />
                  );
                })()}

                <View style={styles.detailGroup}>
                  <Text style={styles.detailLabel}>Nama Produk</Text>
                  <Text style={styles.detailText} numberOfLines={2} adjustsFontSizeToFit minimumFontScale={0.8}>{selectedProduct.name}</Text>
                </View>

                <View style={styles.detailGroup}>
                  <Text style={styles.detailLabel}>Kode Produk (SKU)</Text>
                  <Text style={styles.detailText} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8}>{selectedProduct.code}</Text>
                </View>

                <View style={styles.detailGroup}>
                  <Text style={styles.detailLabel}>Barcode</Text>
                  <Text style={styles.detailText} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8}>{selectedProduct.barcode || '-'}</Text>
                </View>

                <View style={styles.detailGroup}>
                  <Text style={styles.detailLabel}>Kategori</Text>
                  <Text style={styles.detailText}>
                    {selectedProduct.category?.name || 'Umum'}
                    {selectedProduct.subCategory && ` / ${selectedProduct.subCategory.name}`}
                  </Text>
                </View>

                <View style={styles.detailGroup}>
                  <Text style={styles.detailLabel}>Deskripsi</Text>
                  <Text style={styles.detailText}>
                    {selectedProduct.description || 'Tidak ada deskripsi.'}
                  </Text>
                </View>

                <View style={styles.detailGroup}>
                  <Text style={styles.detailLabel}>Batas Minimum Stok</Text>
                  <Text style={styles.detailText}>{selectedProduct.minStock} unit</Text>
                </View>

                {/* Units List */}
                <Text style={styles.subTitle}>Daftar Satuan Penjualan</Text>
                <View style={styles.unitsContainer}>
                  {selectedProduct.productUnits?.map((pu) => (
                    <View key={pu.id} style={styles.unitRow}>
                      <View style={[styles.unitLeft, { flex: 1, flexShrink: 1, minWidth: 0 }]}>
                        <Ionicons name="pricetag-outline" size={16} color={Colors.primaryStart} />
                        <Text style={styles.unitRowName} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8}>
                          {pu.unit?.name} {pu.isPrimary && '(Utama)'}
                        </Text>
                      </View>
                      <View style={[styles.unitRight, { flexShrink: 0 }]}>
                        <Text style={styles.unitPriceText} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8}>
                          Rp {pu.sellPrice.toLocaleString('id-ID')}
                        </Text>
                        {!isAdmin() ? null : (
                          <Text style={{ fontSize: 10, color: Colors.textTertiary, textAlign: 'right' }}>
                            Beli: Rp {pu.buyPrice.toLocaleString('id-ID')}
                          </Text>
                        )}
                      </View>
                    </View>
                  ))}
                </View>
              </ScrollView>
            )}

            {/* Action buttons pinned at bottom — always visible */}
            {selectedProduct && isAdmin() && (
              <View style={styles.adminActions}>
                <GradientButton
                  title="Edit Produk"
                  onPress={() => handleOpenEditForm(selectedProduct)}
                  variant="primary"
                  style={{ flex: 1 }}
                />
                <TouchableOpacity
                  style={styles.deleteBtn}
                  onPress={() => handleDeleteProduct(selectedProduct)}
                  hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                  accessibilityLabel="Hapus produk"
                  accessibilityRole="button"
                >
                  <Ionicons name="trash-outline" size={20} color={Colors.error} />
                </TouchableOpacity>
              </View>
            )}

            <GradientButton
              title="Tutup"
              onPress={() => {
                setShowDetailModal(false);
                setSelectedProduct(null);
              }}
              variant="outline"
              fullWidth
              style={{ marginTop: Spacing.md }}
            />
          </View>
        </View>
      </Modal>

      {/* --- FORM MODAL (ADD / EDIT) --- */}
      <Modal
        visible={showFormModal}
        animationType="slide"
        onRequestClose={() => setShowFormModal(false)}
      >
        <SafeAreaView style={styles.formContainer}>
          {/* UI fix (9 Des 2026): KeyboardAvoidingView supaya tombol Simpan
              tetap terjangkau saat keyboard terbuka. */}
          <KeyboardAvoidingView
            style={{ flex: 1 }}
            behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
          >
          <View style={styles.formHeader}>
            <TouchableOpacity
              onPress={() => setShowFormModal(false)}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              accessibilityLabel="Kembali"
              accessibilityRole="button"
            >
              <Ionicons name="arrow-back" size={24} color={Colors.textPrimary} />
            </TouchableOpacity>
            <Text style={styles.formHeaderTitle}>
              {isEditing ? 'Ubah Produk' : 'Tambah Produk Baru'}
            </Text>
            <View style={{ width: 24 }} />
          </View>

          <ScrollView
            style={{ flex: 1 }}
            contentContainerStyle={styles.formContent}
            keyboardShouldPersistTaps="handled"
          >
            <View style={styles.inputGroup}>
              <Text style={styles.inputLabel}>Nama Produk *</Text>
              <TextInput
                style={styles.textInput}
                placeholder="Contoh: Semen Padang 50kg"
                placeholderTextColor={Colors.textTertiary}
                value={formName}
                onChangeText={setFormName}
                returnKeyType="next"
                accessibilityLabel="Nama produk"
              />
            </View>

            <View style={styles.inputGroup}>
              <Text style={styles.inputLabel}>Barcode (Opsional)</Text>
              <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                <TextInput
                  style={[styles.textInput, { flex: 1 }]}
                  placeholder="Scan / Ketik Barcode"
                  placeholderTextColor={Colors.textTertiary}
                  value={formBarcode}
                  onChangeText={setFormBarcode}
                  accessibilityLabel="Barcode produk"
                />
                <TouchableOpacity
                  style={{ marginLeft: 12, backgroundColor: Colors.primaryStart + '15', padding: 12, borderRadius: BorderRadius.md }}
                  onPress={openScanner}
                  hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                  accessibilityLabel="Pindai barcode"
                  accessibilityRole="button"
                >
                  <Ionicons name="barcode-outline" size={24} color={Colors.primaryStart} />
                </TouchableOpacity>
              </View>
            </View>

            <View style={styles.inputGroup}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                <Text style={styles.inputLabel}>Kategori *</Text>
                <TouchableOpacity
                  style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}
                  onPress={() => setShowAddCategoryModal(true)}
                  hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                  accessibilityLabel="Tambah kategori baru"
                  accessibilityRole="button"
                >
                  <Ionicons name="add-circle-outline" size={16} color={Colors.primaryStart} />
                  <Text style={{ fontSize: FontSize.xs, color: Colors.primaryStart, fontWeight: FontWeight.bold }}>+ Kategori</Text>
                </TouchableOpacity>
              </View>
              <View style={styles.pickerWrapper}>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
                  {categories.map((cat) => (
                    <TouchableOpacity
                      key={cat.id}
                      style={[
                        styles.pickerItem,
                        formCategory === cat.id && styles.pickerItemActive,
                      ]}
                      onPress={() => {
                        setFormCategory(cat.id);
                        setFormSubCategory(''); // Reset subcategory when category changes
                      }}
                    >
                      <Text style={[styles.pickerText, formCategory === cat.id && styles.pickerTextActive]}>
                        {cat.name}
                      </Text>
                    </TouchableOpacity>
                  ))}
                </ScrollView>
              </View>
            </View>

            {/* Sub-Category Picker */}
            {formCategory ? (
              <View style={styles.inputGroup}>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                  <Text style={styles.inputLabel}>Sub-Kategori</Text>
                  <TouchableOpacity
                    style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}
                    onPress={() => setShowAddSubCategoryModal(true)}
                    hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                    accessibilityLabel="Tambah sub-kategori baru"
                    accessibilityRole="button"
                  >
                    <Ionicons name="add-circle-outline" size={16} color={Colors.primaryStart} />
                    <Text style={{ fontSize: FontSize.xs, color: Colors.primaryStart, fontWeight: FontWeight.bold }}>+ Sub-Kategori</Text>
                  </TouchableOpacity>
                </View>
                <View style={styles.pickerWrapper}>
                  {(() => {
                    const selectedCatObj = categories.find(c => c.id === formCategory);
                    const subCats = selectedCatObj?.subCategories || [];
                    if (subCats.length === 0) {
                      return <Text style={{ fontSize: FontSize.xs, color: Colors.textTertiary, fontStyle: 'italic', paddingVertical: 8 }}>Tidak ada sub-kategori. Klik "+ Sub-Kategori" untuk membuat baru.</Text>;
                    }
                    return (
                      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
                        <TouchableOpacity
                          style={[
                            styles.pickerItem,
                            !formSubCategory && styles.pickerItemActive,
                          ]}
                          onPress={() => setFormSubCategory('')}
                        >
                          <Text style={[styles.pickerText, !formSubCategory && styles.pickerTextActive]}>
                            Tanpa Sub-Kategori
                          </Text>
                        </TouchableOpacity>
                        {subCats.map((sub) => (
                          <TouchableOpacity
                            key={sub.id}
                            style={[
                              styles.pickerItem,
                              formSubCategory === sub.id && styles.pickerItemActive,
                            ]}
                            onPress={() => setFormSubCategory(sub.id)}
                          >
                            <Text style={[styles.pickerText, formSubCategory === sub.id && styles.pickerTextActive]}>
                              {sub.name}
                            </Text>
                          </TouchableOpacity>
                        ))}
                      </ScrollView>
                    );
                  })()}
                </View>
              </View>
            ) : null}

            {/* Foto Produk Section */}
            <View style={styles.inputGroup}>
              <Text style={styles.inputLabel}>Foto Produk</Text>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: Spacing.md, marginTop: 4 }}>
                {formImageUrl ? (
                  <View style={{ position: 'relative' }}>
                    <ProductImage
                      uri={formImageUrl}
                      style={{ width: 80, height: 80, borderRadius: BorderRadius.md, backgroundColor: Colors.surfaceLight }}
                    />
                    <TouchableOpacity
                      onPress={handleRemoveImage}
                      hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                      accessibilityLabel="Hapus foto produk"
                      accessibilityRole="button"
                      style={{
                        position: 'absolute',
                        top: -8,
                        right: -8,
                        backgroundColor: Colors.error,
                        borderRadius: 12,
                        width: 24,
                        height: 24,
                        alignItems: 'center',
                        justifyContent: 'center',
                        borderWidth: 1.5,
                        borderColor: '#fff'
                      }}
                    >
                      <Ionicons name="close" size={14} color="#fff" />
                    </TouchableOpacity>
                  </View>
                ) : (
                  <TouchableOpacity
                    onPress={handleSelectImageSource}
                    hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                    accessibilityLabel="Tambah foto produk"
                    accessibilityRole="button"
                    style={{
                      width: 80,
                      height: 80,
                      borderRadius: BorderRadius.md,
                      borderWidth: 1,
                      borderColor: Colors.border,
                      borderStyle: 'dashed',
                      alignItems: 'center',
                      justifyContent: 'center',
                      backgroundColor: Colors.surface
                    }}
                  >
                    {uploadingImage ? (
                      <ActivityIndicator size="small" color={Colors.primaryStart} />
                    ) : (
                      <>
                        <Ionicons name="camera-outline" size={24} color={Colors.textTertiary} />
                        <Text style={{ fontSize: 9, color: Colors.textTertiary, marginTop: 4 }}>Tambah Foto</Text>
                      </>
                    )}
                  </TouchableOpacity>
                )}
                {uploadingImage && (
                  <Text style={{ fontSize: FontSize.xs, color: Colors.textSecondary }}>Mengompres & Mengunggah...</Text>
                )}
                {formImageUrl && !uploadingImage && (
                  <Text style={{ fontSize: FontSize.xs, color: Colors.success, fontWeight: 'bold' }}>✓ Foto terunggah (sangat kecil & terkompresi)</Text>
                )}
              </View>
            </View>

            <View style={styles.inputGroup}>
              <Text style={styles.inputLabel}>Batas Stok Minimum</Text>
              <TextInput
                style={styles.textInput}
                keyboardType="numeric"
                value={formMinStock}
                onChangeText={setFormMinStock}
                accessibilityLabel="Batas stok minimum"
              />
            </View>

            <View style={styles.inputGroup}>
              <Text style={styles.inputLabel}>Deskripsi</Text>
              <TextInput
                style={[styles.textInput, { height: 80, textAlignVertical: 'top', paddingTop: 10 }]}
                placeholder="Keterangan produk..."
                placeholderTextColor={Colors.textTertiary}
                multiline
                numberOfLines={3}
                value={formDescription}
                onChangeText={setFormDescription}
                accessibilityLabel="Deskripsi produk"
              />
            </View>

            <View style={[styles.inputGroup, styles.switchGroup]}>
              <Text style={styles.inputLabel}>Status Aktif</Text>
              <Switch
                value={formIsActive}
                onValueChange={setFormIsActive}
                trackColor={{ false: Colors.border, true: Colors.success }}
                thumbColor="#fff"
              />
            </View>

            {/* Units list in form */}
            <View style={styles.unitsSectionHeader}>
              <Text style={styles.unitsSectionTitle}>Satuan & Harga Jual *</Text>
              <TouchableOpacity
                style={styles.addUnitBtn}
                onPress={() => {
                  setEditingUnitId(null);
                  setTempUnitId(units[0]?.id || '');
                  setTempConversion('1');
                  setTempBuyPrice('0');
                  setTempSellPrice('0');
                  setTempIsPrimary(formProductUnits.length === 0); // default primary for the first unit
                  setShowAddUnitForm(true);
                }}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                accessibilityLabel="Tambah satuan penjualan"
                accessibilityRole="button"
              >
                <Ionicons name="add-circle-outline" size={18} color={Colors.primaryStart} />
                <Text style={styles.addUnitBtnText}>Tambah Satuan</Text>
              </TouchableOpacity>
            </View>

            <View style={styles.addedUnitsList}>
              {formProductUnits.map((item, index) => {
                const unitName = units.find((u) => u.id === item.unitId)?.name || 'Satuan';
                return (
                  <View key={item.unitId + index} style={styles.formUnitCard}>
                    <View style={styles.formUnitCardLeft}>
                      <Text style={styles.formUnitCardTitle}>
                        {unitName} {item.isPrimary && '(Utama)'}
                      </Text>
                      <Text style={styles.formUnitCardDesc}>
                        Konversi: {item.conversionValue} | Beli: Rp {item.buyPrice.toLocaleString('id-ID')}
                      </Text>
                    </View>
                    <View style={styles.formUnitCardRight}>
                      <Text style={styles.formUnitCardPrice}>
                        Rp {item.sellPrice.toLocaleString('id-ID')}
                      </Text>
                      <View style={{ flexDirection: 'row', gap: 8, marginTop: 4 }}>
                        <TouchableOpacity
                          onPress={() => handleEditUnitInForm(item.unitId)}
                          style={styles.removeUnitBtn}
                          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                          accessibilityLabel={`Ubah satuan ${unitName}`}
                          accessibilityRole="button"
                        >
                          <Ionicons name="create-outline" size={16} color={Colors.primaryStart} />
                        </TouchableOpacity>
                        <TouchableOpacity
                          onPress={() => handleRemoveUnitFromForm(item.unitId)}
                          style={styles.removeUnitBtn}
                          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                          accessibilityLabel={`Hapus satuan ${unitName}`}
                          accessibilityRole="button"
                        >
                          <Ionicons name="trash-outline" size={16} color={Colors.error} />
                        </TouchableOpacity>
                      </View>
                    </View>
                  </View>
                );
              })}
              {formProductUnits.length === 0 && (
                <Text style={styles.emptyUnitsText}>Belum ada satuan ditambahkan.</Text>
              )}
            </View>

            <View style={{ height: Spacing['3xl'] }} />
          </ScrollView>

          <View style={styles.formFooter}>
            <GradientButton
              title="Simpan Produk"
              onPress={handleFormSubmit}
              loading={savingProduct}
              variant="primary"
              fullWidth
            />
          </View>
          </KeyboardAvoidingView>
        </SafeAreaView>

      </Modal>

      {/* --- ADD UNIT INNER MODAL --- */}
      <Modal visible={showAddUnitForm} transparent animationType="fade" onRequestClose={() => { setShowAddUnitForm(false); setEditingUnitId(null); }}>
        <View style={styles.modalOverlay}>
          <GlassCard padding={24} intensity={70} style={styles.addUnitModalCard}>
            {/* WS-4 (27 Nov 2026): isi dibungkus ScrollView — 5 grup input +
                switch + 2 tombol (±660px); saat keyboard terbuka tombol
                "Tambahkan" di bawah tidak terjangkau tanpa scroll. Gap antar
                isi pindah ke contentContainerStyle karena GlassCard kini
                hanya punya satu anak (ScrollView). */}
            <ScrollView style={{ flex: 1 }} contentContainerStyle={{ flexGrow: 1, gap: Spacing.md, paddingBottom: 8 }} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
            <Text style={styles.modalTitle}>Tambah Satuan Penjualan</Text>

            <View style={styles.inputGroup}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                <Text style={styles.inputLabel}>Satuan *</Text>
                <TouchableOpacity
                  style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}
                  onPress={() => setShowAddUnitMasterModal(true)}
                  hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                  accessibilityLabel="Buat master satuan baru"
                  accessibilityRole="button"
                >
                  <Ionicons name="add-circle-outline" size={16} color={Colors.primaryStart} />
                  <Text style={{ fontSize: FontSize.xs, color: Colors.primaryStart, fontWeight: 'bold' }}>+ Satuan Baru</Text>
                </TouchableOpacity>
              </View>
              <View style={styles.pickerWrapper}>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
                  {units.map((u) => (
                    <TouchableOpacity
                      key={u.id}
                      style={[
                        styles.pickerItem,
                        tempUnitId === u.id && styles.pickerItemActive,
                      ]}
                      onPress={() => setTempUnitId(u.id)}
                    >
                      <Text style={[styles.pickerText, tempUnitId === u.id && styles.pickerTextActive]}>
                        {u.name}
                      </Text>
                    </TouchableOpacity>
                  ))}
                </ScrollView>
              </View>
            </View>

            <View style={styles.inputGroup}>
              <Text style={styles.inputLabel}>Nilai Konversi * (Satuan Utama = 1)</Text>
              <TextInput
                style={styles.textInput}
                keyboardType="numeric"
                value={tempConversion}
                onChangeText={handleConversionChange}
                editable={!tempIsPrimary}
                accessibilityLabel="Nilai konversi satuan"
              />
            </View>

            <View style={styles.inputGroup}>
              <Text style={styles.inputLabel}>Harga Beli (Rp) *</Text>
              <TextInput
                style={styles.textInput}
                keyboardType="numeric"
                value={tempBuyPrice}
                onChangeText={setTempBuyPrice}
                accessibilityLabel="Harga beli satuan"
              />
            </View>

            <View style={styles.inputGroup}>
              <Text style={styles.inputLabel}>Harga Jual (Rp) *</Text>
              <TextInput
                style={styles.textInput}
                keyboardType="numeric"
                value={tempSellPrice}
                onChangeText={setTempSellPrice}
                accessibilityLabel="Harga jual satuan"
              />
            </View>

            <View style={[styles.inputGroup, styles.switchGroup]}>
              <Text style={styles.inputLabel}>Sebagai Satuan Utama (Primary)</Text>
              <Switch
                value={tempIsPrimary}
                onValueChange={(val) => {
                  setTempIsPrimary(val);
                  if (val) setTempConversion('1'); // primary must be 1
                }}
              />
            </View>

            <View style={{ gap: Spacing.sm, marginTop: Spacing.lg }}>
              <GradientButton
                title="Tambahkan"
                onPress={handleAddUnitToForm}
                variant="primary"
                fullWidth
              />
              <GradientButton
                title="Batal"
                onPress={() => { setShowAddUnitForm(false); setEditingUnitId(null); }}
                variant="outline"
                fullWidth
              />
            </View>
            </ScrollView>
          </GlassCard>
        </View>
      </Modal>

      {/* --- ADD CATEGORY MODAL --- */}
      <Modal
        visible={showAddCategoryModal}
        transparent
        animationType="fade"
        onRequestClose={() => {
          setShowAddCategoryModal(false);
          setNewCategoryName('');
          setNewCategoryDesc('');
        }}
      >
        <View style={styles.modalOverlay}>
          <GlassCard padding={24} intensity={70} style={styles.addUnitModalCard}>
            <Text style={styles.modalTitle}>Tambah Kategori Baru</Text>

            <View style={styles.inputGroup}>
              <Text style={styles.inputLabel}>Nama Kategori *</Text>
              <TextInput
                style={styles.textInput}
                placeholder="Nama kategori baru"
                placeholderTextColor={Colors.textTertiary}
                value={newCategoryName}
                onChangeText={setNewCategoryName}
                accessibilityLabel="Nama kategori baru"
              />
            </View>

            <View style={styles.inputGroup}>
              <Text style={styles.inputLabel}>Deskripsi (Opsional)</Text>
              <TextInput
                style={styles.textInput}
                placeholder="Keterangan singkat"
                placeholderTextColor={Colors.textTertiary}
                value={newCategoryDesc}
                onChangeText={setNewCategoryDesc}
                accessibilityLabel="Deskripsi kategori baru"
              />
            </View>

            <View style={{ gap: Spacing.sm, marginTop: Spacing.lg }}>
              <GradientButton
                title="Simpan Kategori"
                onPress={handleCreateCategory}
                loading={savingCategory}
                variant="primary"
                fullWidth
              />
              <GradientButton
                title="Batal"
                onPress={() => {
                  setShowAddCategoryModal(false);
                  setNewCategoryName('');
                  setNewCategoryDesc('');
                }}
                variant="outline"
                fullWidth
              />
            </View>
          </GlassCard>
        </View>
      </Modal>

      {/* --- ADD SUB-CATEGORY MODAL --- */}
      <Modal
        visible={showAddSubCategoryModal}
        transparent
        animationType="fade"
        onRequestClose={() => {
          setShowAddSubCategoryModal(false);
          setNewSubCategoryName('');
        }}
      >
        <View style={styles.modalOverlay}>
          <GlassCard padding={24} intensity={70} style={styles.addUnitModalCard}>
            <Text style={styles.modalTitle}>Tambah Sub-Kategori</Text>

            {(() => {
              const parentCat = categories.find(c => c.id === formCategory);
              return (
                <View style={{ marginBottom: Spacing.xs }}>
                  <Text style={{ fontSize: FontSize.xs, color: Colors.textTertiary }}>Kategori Utama:</Text>
                  <Text style={{ fontSize: FontSize.sm, fontWeight: FontWeight.bold, color: Colors.textPrimary }}>
                    {parentCat ? parentCat.name : '-'}
                  </Text>
                </View>
              );
            })()}

            <View style={styles.inputGroup}>
              <Text style={styles.inputLabel}>Nama Sub-Kategori *</Text>
              <TextInput
                style={styles.textInput}
                placeholder="Nama sub-kategori baru"
                placeholderTextColor={Colors.textTertiary}
                value={newSubCategoryName}
                onChangeText={setNewSubCategoryName}
                accessibilityLabel="Nama sub-kategori baru"
              />
            </View>

            <View style={{ gap: Spacing.sm, marginTop: Spacing.lg }}>
              <GradientButton
                title="Simpan Sub-Kategori"
                onPress={handleCreateSubCategory}
                loading={savingSubCategory}
                variant="primary"
                fullWidth
              />
              <GradientButton
                title="Batal"
                onPress={() => {
                  setShowAddSubCategoryModal(false);
                  setNewSubCategoryName('');
                }}
                variant="outline"
                fullWidth
              />
            </View>
          </GlassCard>
        </View>
      </Modal>

      {/* --- QUICK ADD UNIT MODAL --- */}
      <Modal visible={showAddUnitMasterModal} transparent animationType="fade" onRequestClose={() => setShowAddUnitMasterModal(false)}>
        <View style={styles.modalOverlay}>
          <GlassCard padding={24} intensity={70} style={styles.addUnitModalCard}>
            <Text style={styles.modalTitle}>Buat Master Satuan Baru</Text>

            <View style={styles.inputGroup}>
              <Text style={styles.inputLabel}>Nama Satuan *</Text>
              <TextInput
                style={styles.textInput}
                placeholder="Contoh: Lusin, Box, Kg"
                placeholderTextColor={Colors.textTertiary}
                value={newUnitName}
                onChangeText={setNewUnitName}
                accessibilityLabel="Nama satuan baru"
              />
            </View>

            <View style={styles.inputGroup}>
              <Text style={styles.inputLabel}>Simbol (Opsional)</Text>
              <TextInput
                style={styles.textInput}
                placeholder="Contoh: lsn, box, kg"
                placeholderTextColor={Colors.textTertiary}
                value={newUnitSymbol}
                onChangeText={setNewUnitSymbol}
                accessibilityLabel="Simbol satuan baru"
              />
            </View>

            <View style={{ gap: Spacing.sm, marginTop: Spacing.lg }}>
              <GradientButton
                title="Simpan Satuan"
                onPress={handleCreateUnitMaster}
                loading={savingUnit}
                variant="primary"
                fullWidth
              />
              <GradientButton
                title="Batal"
                onPress={() => setShowAddUnitMasterModal(false)}
                variant="outline"
                fullWidth
              />
            </View>
          </GlassCard>
        </View>
      </Modal>

      {/* --- SCANNER MODAL --- */}
      <Modal visible={showScanner} transparent animationType="fade" onRequestClose={() => setShowScanner(false)}>
        <View style={styles.scannerOverlay}>
          <Text style={{ color: '#FFFFFF', marginBottom: Spacing.xl, fontSize: FontSize.md }}>Arahkan ke Barcode</Text>
          <View style={styles.scannerFrame}>
            {showScanner && permission?.granted && (
              <CameraView
                style={{ flex: 1 }}
                facing="back"
                onBarcodeScanned={handleBarcodeScanned}
              />
            )}
          </View>
          <TouchableOpacity
            style={{ marginTop: Spacing['3xl'], backgroundColor: Colors.error, paddingHorizontal: 24, paddingVertical: 12, borderRadius: BorderRadius.md }}
            onPress={() => setShowScanner(false)}
          >
            <Text style={{ color: '#FFFFFF', fontWeight: 'bold' }}>Batal Scan</Text>
          </TouchableOpacity>
        </View>
      </Modal>

    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: 'transparent',  // WS-6: tembus ke AppBackground app-wide
  },
  header: {
    padding: Spacing.lg,
    backgroundColor: Colors.backgroundSecondary,
    borderBottomWidth: 1,
    borderColor: Colors.border,
    gap: Spacing.md,
  },
  searchWrapper: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: Colors.surface,
    borderRadius: BorderRadius.md,
    borderWidth: 1,
    borderColor: Colors.border,
    height: 48,
    paddingHorizontal: Spacing.md,
    gap: Spacing.sm,
  },
  searchInput: {
    flex: 1,
    color: Colors.textPrimary,
    fontSize: FontSize.md,
  },
  addIconBtn: {
    paddingLeft: Spacing.xs,
  },
  categoriesScroll: {
    gap: Spacing.sm,
  },
  categoryBadge: {
    paddingHorizontal: Spacing.md,
    paddingVertical: 6,
    borderRadius: BorderRadius.full,
    backgroundColor: Colors.glass,
    borderWidth: 1,
    borderColor: Colors.glassBorder,
  },
  categoryBadgeActive: {
    backgroundColor: Colors.primary,
    borderColor: Colors.primary,
  },
  categoryText: {
    fontSize: FontSize.xs,
    fontWeight: FontWeight.medium,
    color: Colors.textSecondary,
  },
  categoryTextActive: {
    color: '#FFFFFF',
    fontWeight: FontWeight.bold,
  },
  loadingBox: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  // UI fix (9 Des 2026): tampilan daftar kosong / gagal muat (ListEmptyComponent).
  emptyBox: {
    alignItems: 'center',
    justifyContent: 'center',
    padding: 48,
    gap: 12,
  },
  emptyTitle: {
    fontSize: FontSize.lg,
    fontWeight: FontWeight.bold,
    color: Colors.textPrimary,
    textAlign: 'center',
  },
  emptyDesc: {
    fontSize: FontSize.sm,
    color: Colors.textSecondary,
    textAlign: 'center',
  },
  listContainer: {
    padding: Spacing.lg,
    gap: Spacing.md,
  },
  productCard: {
    backgroundColor: Colors.backgroundSecondary,
  },
  cardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    borderBottomWidth: 1,
    borderColor: Colors.border,
    paddingBottom: Spacing.md,
  },
  cardHeaderLeft: {
    flex: 1,
    flexShrink: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
  },
  // UI fix (9 Des 2026): teks nama/kode boleh menyusut di layar sempit.
  cardTextWrap: {
    flex: 1,
    flexShrink: 1,
    minWidth: 0,
  },
  iconBg: {
    width: 40,
    height: 40,
    borderRadius: BorderRadius.md,
    backgroundColor: Colors.primaryStart + '20',
    alignItems: 'center',
    justifyContent: 'center',
  },
  productName: {
    fontSize: FontSize.md,
    fontWeight: FontWeight.bold,
    color: Colors.textPrimary,
    flexShrink: 1,
  },
  productCode: {
    fontSize: FontSize.xs,
    color: Colors.textTertiary,
    marginTop: 2,
    flexShrink: 1,
  },
  activeBadge: {
    flexShrink: 0,
    borderWidth: 1,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: BorderRadius.sm,
  },
  activeBadgeOn: {
    backgroundColor: Colors.successLight,
    borderColor: Colors.success,
  },
  activeBadgeOff: {
    backgroundColor: 'rgba(107, 114, 128, 0.15)',
    borderColor: '#9CA3AF',
  },
  activeBadgeText: {
    fontSize: 9,
    fontWeight: 'bold',
  },
  activeBadgeTextOn: {
    color: Colors.success,
  },
  activeBadgeTextOff: {
    color: '#9CA3AF',
  },
  cardInfoRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: Spacing.md,
  },
  infoLabel: {
    fontSize: 10,
    color: Colors.textTertiary,
    textTransform: 'uppercase',
  },
  infoValue: {
    fontSize: FontSize.md,
    fontWeight: FontWeight.bold,
    color: Colors.textPrimary,
    marginTop: 2,
  },
  unitText: {
    fontSize: FontSize.xs,
    fontWeight: FontWeight.medium,
    color: Colors.textTertiary,
  },
  alignRight: {
    alignItems: 'flex-end',
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: Colors.overlay,
    justifyContent: 'center',
    alignItems: 'center',
    padding: Spacing['2xl'],
  },
  detailModal: {
    width: '100%',
    maxWidth: 400,
    backgroundColor: Colors.surface,
    borderRadius: BorderRadius.lg,
    padding: Spacing.lg,
    ...Shadow.card,
    overflow: 'hidden',
  },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    borderBottomWidth: 1,
    borderColor: Colors.border,
    paddingBottom: Spacing.md,
    marginBottom: Spacing.md,
  },
  modalTitle: {
    fontSize: FontSize.lg,
    fontWeight: FontWeight.bold,
    color: Colors.textPrimary,
  },
  modalContent: {
    gap: Spacing.md,
  },
  detailGroup: {
    marginBottom: Spacing.xs,
  },
  detailLabel: {
    fontSize: 10,
    color: Colors.textTertiary,
    textTransform: 'uppercase',
  },
  detailText: {
    fontSize: FontSize.md,
    color: Colors.textPrimary,
    fontWeight: FontWeight.medium,
    marginTop: 2,
  },
  subTitle: {
    fontSize: FontSize.sm,
    fontWeight: FontWeight.bold,
    color: Colors.textSecondary,
    marginTop: Spacing.md,
    marginBottom: Spacing.xs,
  },
  unitsContainer: {
    gap: Spacing.sm,
  },
  unitRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: Colors.surfaceLight,
    borderRadius: BorderRadius.sm,
    padding: Spacing.md,
    borderWidth: 1,
    borderColor: Colors.border,
  },
  unitLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
  },
  unitRowName: {
    fontSize: FontSize.sm,
    fontWeight: FontWeight.bold,
    color: Colors.textPrimary,
    flexShrink: 1,
  },
  unitRight: {},
  unitPriceText: {
    fontSize: FontSize.sm,
    color: Colors.success,
    fontWeight: FontWeight.semibold,
  },
  adminActions: {
    flexDirection: 'row',
    gap: Spacing.md,
    marginTop: Spacing.md,
    alignItems: 'center',
  },
  deleteBtn: {
    width: 48,
    height: 48,
    borderRadius: BorderRadius.md,
    borderWidth: 1.5,
    borderColor: Colors.error,
    alignItems: 'center',
    justifyContent: 'center',
  },

  formContainer: {
    flex: 1,
    backgroundColor: Colors.background,
  },
  formHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: Spacing.lg,
    height: 64,
    backgroundColor: Colors.surface,
    borderBottomWidth: 1,
    borderColor: Colors.border,
  },
  formHeaderTitle: {
    fontSize: FontSize.lg,
    fontWeight: FontWeight.bold,
    color: Colors.textPrimary,
  },
  formContent: {
    padding: Spacing.lg,
    gap: Spacing.md,
    flexGrow: 1,
  },
  inputGroup: {
    gap: 6,
  },
  inputLabel: {
    fontSize: FontSize.sm,
    fontWeight: FontWeight.semibold,
    color: Colors.textSecondary,
  },
  textInput: {
    backgroundColor: Colors.surface,
    borderWidth: 1,
    borderColor: Colors.border,
    borderRadius: BorderRadius.md,
    height: 48,
    paddingHorizontal: Spacing.md,
    fontSize: FontSize.md,
    color: Colors.textPrimary,
  },
  pickerWrapper: {
    flexDirection: 'row',
    paddingVertical: 4,
  },
  pickerItem: {
    paddingHorizontal: Spacing.md,
    paddingVertical: 8,
    borderRadius: BorderRadius.full,
    backgroundColor: Colors.surfaceLight,
    borderWidth: 1,
    borderColor: Colors.border,
  },
  pickerItemActive: {
    backgroundColor: Colors.primaryStart,
    borderColor: Colors.primaryStart,
  },
  pickerText: {
    fontSize: FontSize.sm,
    color: Colors.textSecondary,
  },
  pickerTextActive: {
    color: '#fff',
    fontWeight: FontWeight.bold,
  },
  switchGroup: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 4,
  },
  unitsSectionHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: Spacing.lg,
    borderTopWidth: 1,
    borderColor: Colors.border,
    paddingTop: Spacing.lg,
  },
  unitsSectionTitle: {
    fontSize: FontSize.md,
    fontWeight: FontWeight.bold,
    color: Colors.textPrimary,
  },
  addUnitBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  addUnitBtnText: {
    fontSize: FontSize.sm,
    color: Colors.primaryStart,
    fontWeight: FontWeight.bold,
  },
  addedUnitsList: {
    gap: Spacing.sm,
    marginTop: Spacing.sm,
  },
  formUnitCard: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: Spacing.md,
    backgroundColor: Colors.surface,
    borderWidth: 1,
    borderColor: Colors.border,
    borderRadius: BorderRadius.md,
  },
  formUnitCardLeft: {
    flex: 1,
    flexShrink: 1,
    minWidth: 0,
    gap: 2,
  },
  formUnitCardTitle: {
    fontSize: FontSize.sm,
    fontWeight: FontWeight.bold,
    color: Colors.textPrimary,
  },
  formUnitCardDesc: {
    fontSize: 11,
    color: Colors.textTertiary,
  },
  formUnitCardRight: {
    alignItems: 'flex-end',
    gap: 4,
  },
  formUnitCardPrice: {
    fontSize: FontSize.md,
    fontWeight: FontWeight.bold,
    color: Colors.success,
  },
  removeUnitBtn: {
    padding: 2,
  },
  emptyUnitsText: {
    fontSize: FontSize.sm,
    color: Colors.textTertiary,
    textAlign: 'center',
    fontStyle: 'italic',
    paddingVertical: Spacing.md,
  },
  formFooter: {
    padding: Spacing.lg,
    backgroundColor: Colors.surface,
    borderTopWidth: 1,
    borderColor: Colors.border,
  },
  addUnitModalCard: {
    width: '100%',
    maxWidth: 360,
    maxHeight: '85%',
    gap: Spacing.md,
  },
  scannerOverlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(0,0,0,0.8)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  scannerFrame: {
    width: 250,
    height: 250,
    borderWidth: 2,
    borderColor: Colors.primaryStart,
    backgroundColor: 'transparent',
    overflow: 'hidden',
    borderRadius: 16,
  },
});

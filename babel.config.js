// APK-LOW-03 (round 2): console.* dihapus dari build produksi supaya
// log diagnostik (termasuk sisa prefix token / URL update) tidak ikut
// terkirim di APK release. Di development console tetap jalan seperti
// biasa — plugin hanya aktif saat BABEL_ENV/NODE_ENV = production
// (cara Expo membedakan build release vs dev).
module.exports = function (api) {
  api.cache(true);
  return {
    presets: ['babel-preset-expo'],
    env: {
      production: {
        plugins: ['transform-remove-console'],
      },
    },
  };
};

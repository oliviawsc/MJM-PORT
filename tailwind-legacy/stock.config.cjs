// Same theme as the tailwind.config the Stock pages gave the Tailwind CDN before.
module.exports = {
  content: ['stock/*.html', 'stock/lib.js'],
  theme: { extend: {
    fontFamily: { sans: ['Inter', 'ui-sans-serif', 'system-ui'] },
    colors: {
      primary: { DEFAULT: '#2E7D32', light: '#E8F5E9', dark: '#1B5E20' },
      canvas: { DEFAULT: '#F8FAFC', dark: '#0D0D14' },
      surface: { DEFAULT: '#FFFFFF', dark: '#16162A' },
    },
  } },
};

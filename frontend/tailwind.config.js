/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        paper: '#F4F7F9',
        sheet: '#FFFFFF',
        ink: { DEFAULT: '#16213A', soft: '#3A4660', muted: '#64708A' },
        rule: '#DCE3EA',
        grid: '#E6ECF1',
        pen: { DEFAULT: '#3347B0', dark: '#26368A', light: '#E8EBF8' },
        marker: { DEFAULT: '#F6D743', soft: '#FDF6CF' },
        low: { DEFAULT: '#C8414F', soft: '#FBE9EB' },
        mid: { DEFAULT: '#C98A1E', soft: '#FCF1DC' },
        high: { DEFAULT: '#00798C', soft: '#DDF1F3' },
        cond: { adaptive: '#3347B0', fixed: '#8A5A9E' },
      },
      fontFamily: {
        display: ['"Bricolage Grotesque"', 'system-ui', 'sans-serif'],
        sans: ['"Atkinson Hyperlegible"', 'system-ui', 'sans-serif'],
      },
      borderRadius: { panel: '10px' },
      boxShadow: {
        lift: '0 1px 0 #DCE3EA, 0 8px 24px -16px rgba(22,33,58,.35)',
      },
    },
  },
  plugins: [],
};

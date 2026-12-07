/**
 * ClaudeX owner app palette: deep navy, white, emerald and greys.
 * Blue is reserved for actions, selection and the "now" marker; amber means
 * the owner must act; grey means we are waiting on the customer.
 * @type {import('tailwindcss').Config}
 */
module.exports = {
  content: ['./app/**/*.{ts,tsx}', './components/**/*.{ts,tsx}'],
  presets: [require('nativewind/preset')],
  theme: {
    extend: {
      colors: {
        navy: { DEFAULT: '#0d1b34', 2: '#16294a', soft: '#b8c3d9' },
        ground: '#f2f4f8',
        line: { DEFAULT: '#e2e6ee', strong: '#d3d9e4' },
        ink: { DEFAULT: '#0f1b33', 2: '#44506a', 3: '#5c6781' },
        blue: { DEFAULT: '#1f6feb', ink: '#1558c9', soft: '#e8f0fe' },
        emerald: { DEFAULT: '#0e9f6e', button: '#0b7a55', ink: '#046c4a', soft: '#e1f5ec' },
        amber: { DEFAULT: '#f5a524', ink: '#7d4a00', soft: '#fff2d9' },
        red: { DEFAULT: '#d93636', ink: '#b42323', soft: '#fdecec' },
        grey: { fill: '#8792a8', soft: '#eef1f6' },
        played: '#5f9e86',
      },
      borderRadius: { control: '12px', card: '14px', sheet: '20px' },
    },
  },
  plugins: [],
};

import tailwindcssAnimate from "tailwindcss-animate";

/** @type {import('tailwindcss').Config} */
export default {
  darkMode: ["class"],
  content: [
    './src/**/*.{ts,tsx,html}',
  ],
  theme: {
  	extend: {
  		// Inter is used when installed locally; otherwise the platform UI font.
  		// No web font is downloaded (the Google Fonts import was removed for privacy).
  		fontFamily: {
  			sans: [
  				'Inter',
  				'ui-sans-serif',
  				'system-ui',
  				'-apple-system',
  				'BlinkMacSystemFont',
  				'"Segoe UI"',
  				'Roboto',
  				'"Helvetica Neue"',
  				'Arial',
  				'sans-serif'
  			]
  		},
  		// Text steps in rem, so Settings → UI Scale (which sets the root size: 13,
  		// 14 or 15.5 px) reaches all of them. At Standard: 11, 12 and 13 px.
  		fontSize: {
  			'2xs': ['0.786rem', { lineHeight: '1.071rem' }],
  			xs: ['0.857rem', { lineHeight: '1.143rem' }],
  			sm: ['0.929rem', { lineHeight: '1.357rem' }]
  		},
  		colors: {
  			border: 'hsl(var(--border))',
  			input: 'hsl(var(--input))',
  			ring: 'hsl(var(--ring))',
  			background: 'hsl(var(--background))',
  			foreground: 'hsl(var(--foreground))',
  			primary: {
  				DEFAULT: 'hsl(var(--primary))',
  				foreground: 'hsl(var(--primary-foreground))'
  			},
  			secondary: {
  				DEFAULT: 'hsl(var(--secondary))',
  				foreground: 'hsl(var(--secondary-foreground))'
  			},
  			destructive: {
  				DEFAULT: 'hsl(var(--destructive))',
  				foreground: 'hsl(var(--destructive-foreground))'
  			},
  			muted: {
  				DEFAULT: 'hsl(var(--muted))',
  				foreground: 'hsl(var(--muted-foreground))'
  			},
  			accent: {
  				DEFAULT: 'hsl(var(--accent))',
  				foreground: 'hsl(var(--accent-foreground))'
  			},
  			success: {
  				DEFAULT: 'hsl(var(--success))',
  				foreground: 'hsl(var(--success-foreground))'
  			},
  			warning: {
  				DEFAULT: 'hsl(var(--warning))',
  				foreground: 'hsl(var(--warning-foreground))'
  			},
  			info: {
  				DEFAULT: 'hsl(var(--info))',
  				foreground: 'hsl(var(--info-foreground))'
  			},
  			archive: {
  				DEFAULT: 'hsl(var(--archive))',
  				foreground: 'hsl(var(--archive-foreground))'
  			},
  			highlight: {
  				DEFAULT: 'hsl(var(--highlight))',
  				foreground: 'hsl(var(--highlight-foreground))'
  			},
  			popover: {
  				DEFAULT: 'hsl(var(--popover))',
  				foreground: 'hsl(var(--popover-foreground))'
  			},
  			card: {
  				DEFAULT: 'hsl(var(--card))',
  				foreground: 'hsl(var(--card-foreground))'
  			}
  		},
  		// Coloured text uses a variant of each hue that passes WCAG AA in every
  		// theme. The hue itself (bg-primary, border-primary…) stays as designed.
  		textColor: {
  			primary: {
  				DEFAULT: 'hsl(var(--primary-text))',
  				foreground: 'hsl(var(--primary-foreground))'
  			},
  			destructive: {
  				DEFAULT: 'hsl(var(--destructive-text))',
  				foreground: 'hsl(var(--destructive-foreground))'
  			},
  			success: {
  				DEFAULT: 'hsl(var(--success-text))',
  				foreground: 'hsl(var(--success-foreground))'
  			},
  			warning: {
  				DEFAULT: 'hsl(var(--warning-text))',
  				foreground: 'hsl(var(--warning-foreground))'
  			},
  			info: {
  				DEFAULT: 'hsl(var(--info-text))',
  				foreground: 'hsl(var(--info-foreground))'
  			},
  			archive: {
  				DEFAULT: 'hsl(var(--archive-text))',
  				foreground: 'hsl(var(--archive-foreground))'
  			},
  			highlight: {
  				DEFAULT: 'hsl(var(--highlight-text))',
  				foreground: 'hsl(var(--highlight-foreground))'
  			}
  		},
  		// Tailwind v4-style small shadows used across the UI (Tailwind 3 has no
  		// shadow-xs / shadow-2xs, so without these the classes were no-ops).
  		boxShadow: {
  			'2xs': '0 1px rgb(0 0 0 / 0.05)',
  			xs: '0 1px 2px 0 rgb(0 0 0 / 0.05)'
  		},
  		transitionTimingFunction: {
  			'out-apple': 'cubic-bezier(0.16, 1, 0.3, 1)'
  		},
  		borderRadius: {
  			lg: 'var(--radius)',
  			md: 'calc(var(--radius) - 2px)',
  			sm: 'calc(var(--radius) - 4px)'
  		},
  		keyframes: {
  			'accordion-down': {
  				from: {
  					height: '0'
  				},
  				to: {
  					height: 'var(--radix-accordion-content-height)'
  				}
  			},
  			'accordion-up': {
  				from: {
  					height: 'var(--radix-accordion-content-height)'
  				},
  				to: {
  					height: '0'
  				}
  			}
  		},
  		animation: {
  			'accordion-down': 'accordion-down 0.2s ease-out',
  			'accordion-up': 'accordion-up 0.2s ease-out'
  		}
  	}
  },
  plugins: [tailwindcssAnimate],
}

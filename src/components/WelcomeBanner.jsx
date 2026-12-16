import { HillsStrip } from './Farm'

const greeting = () => {
  const h = new Date().getHours()
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'
}

// forest banner at the top of each overview page, with a photo from the farms on the right
export default function WelcomeBanner({ name, line, children, img = '/media/photos/farmer-buffalo.jpg' }) {
  return (
    <section className="furrows relative mb-8 animate-rise overflow-hidden rounded-[24px] bg-forest-deep px-6 py-7 text-cream sm:px-8">
      {img ? (
        <div className="pointer-events-none absolute inset-y-0 right-0 hidden w-[55%] max-w-[600px] sm:block">
          <img src={img} alt="" className="h-full w-full object-cover object-[center_28%]" />
          <div className="absolute inset-0 bg-gradient-to-r from-forest-deep via-forest-deep/60 to-forest-deep/0" />
        </div>
      ) : (
        <HillsStrip className="pointer-events-none absolute bottom-0 right-0 hidden h-full sm:block w-[60%] max-w-[460px] opacity-90" />
      )}
      <div className="relative max-w-[560px]">
        <p className="text-[14px] text-cream/70">{greeting()}{name ? `, ${name}` : ''}</p>
        <h1 className="display mt-1 text-[30px] sm:text-[36px]">{line}</h1>
        {children && <div className="mt-5 flex flex-wrap gap-2">{children}</div>}
      </div>
    </section>
  )
}

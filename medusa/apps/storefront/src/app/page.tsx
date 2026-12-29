import Link from "next/link"
import { ProductCard } from "@/components/product-card"
import { listProducts } from "@/lib/data/products"
import { isErpLinkedProduct } from "@/lib/growth/catalog"
import { INDUSTRIES } from "@/lib/industries"

export const dynamic = "force-dynamic"

const HERO_IMAGE =
  "https://trae-api-cn.mchost.guru/api/ide/v1/text_to_image?prompt=industrial%20warehouse%20interior%2C%20stacked%20cardboard%20boxes%20and%20steel%20coils%2C%20cold%20daylight%2C%20wide%20angle%2C%20photorealistic%2C%20muted%20teal%20and%20steel%20tones%2C%20no%20people%2C%20no%20text&image_size=landscape_16_9"

const FLOW = [
  {
    step: "01",
    title: "选型与报价",
    body: "按行业参数选定规格，价格、阶梯价与锁价信息由主数据统一出数。",
  },
  {
    step: "02",
    title: "下单与支付",
    body: "购物车、收货信息与支付在交易层完成，订单号即跨系统幂等键。",
  },
  {
    step: "03",
    title: "排产与发运",
    body: "OFBiz 受理销售订单，扣减库存、排产发运，状态实时回传前台。",
  },
]

export default async function HomePage() {
  // 首页货架只呈现 OFBiz 挂接工业品：多取一些再按挂接标记过滤，避免演示商品占据前四席。
  const { products: latestProducts } = await listProducts({ limit: 48 })
  const products = latestProducts.filter(isErpLinkedProduct).slice(0, 4)

  return (
    <>
      <section
        className="relative flex min-h-[calc(100svh-64px)] items-end overflow-hidden bg-ink"
        style={{
          backgroundImage: `linear-gradient(90deg, rgba(15,22,30,0.94) 0%, rgba(15,22,30,0.72) 46%, rgba(15,22,30,0.35) 100%), url(${HERO_IMAGE})`,
          backgroundSize: "cover",
          backgroundPosition: "center",
        }}
      >
        <div className="grid-lines absolute inset-0 opacity-40" aria-hidden />
        <div className="shell relative z-10 pb-16 pt-28 sm:pb-20">
          <p className="animate-rise flex items-center gap-3 font-mono text-[11px] uppercase tracking-[0.24em] text-white/60">
            <span className="h-px w-10 bg-accent" />
            SOFBiz Platform · ERP + Commerce
          </p>
          <h1
            className="animate-rise mt-6 max-w-3xl text-4xl font-black leading-[1.05] tracking-tight text-white sm:text-6xl lg:text-7xl"
            style={{ animationDelay: "80ms" }}
          >
            八大产业，
            <br />
            一套供应链底座
          </h1>
          <p
            className="animate-rise mt-6 max-w-xl text-base leading-relaxed text-white/65 sm:text-lg"
            style={{ animationDelay: "160ms" }}
          >
            从纺织产业、车联网设备（车载称重、GPS/BD 定位与视频终端）、无人机/无人车成品与配件、
            通讯电子，到纸箱、线缆、钢材，八大产业共用同一套主数据、库存与结算。
            下单即生成销售订单，生产、发运与对账全程可追溯。
          </p>
          <div
            className="animate-rise mt-9 flex flex-wrap gap-3"
            style={{ animationDelay: "240ms" }}
          >
            <Link href="/products" className="btn-primary">
              浏览商品目录
            </Link>
            <Link
              href="/orders"
              className="btn border border-white/25 text-white hover:border-white hover:bg-white hover:text-ink"
            >
              查询订单
            </Link>
          </div>
        </div>
      </section>

      <section id="industries" className="shell py-20 sm:py-24">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <p className="eyebrow">业务板块 / Industries</p>
            <h2 className="mt-3 text-3xl font-black tracking-tight sm:text-4xl">
              八大产业，各有计价逻辑
            </h2>
          </div>
          <p className="max-w-sm text-sm leading-relaxed text-slate">
            产品族、选项与工艺各不相同，但共享单位换算、批次追溯、多仓库存与客户等级价。
          </p>
        </div>

        <div className="mt-12 grid gap-px bg-line md:grid-cols-2 lg:grid-cols-4">
          {INDUSTRIES.map((industry) => (
            <article
              key={industry.slug}
              className="group bg-white p-6 transition-colors duration-300 hover:bg-mist"
            >
              <div className="flex items-baseline justify-between">
                <span className="font-mono text-xs text-accent">{industry.index}</span>
                <span className="h-px w-8 bg-line transition-all duration-300 group-hover:w-14 group-hover:bg-accent" />
              </div>
              <h3 className="mt-10 text-xl font-bold tracking-tight">{industry.name}</h3>
              <p className="mt-3 text-sm leading-relaxed text-slate">{industry.summary}</p>
              <ul className="mt-6 space-y-1.5 border-t border-line pt-4 text-[12px] text-slate">
                {industry.capabilities.map((capability) => (
                  <li key={capability} className="flex items-center gap-2">
                    <span className="text-accent">·</span>
                    {capability}
                  </li>
                ))}
              </ul>
            </article>
          ))}
        </div>
      </section>

      <section className="shell pb-24">
        <div className="flex items-end justify-between border-b border-ink pb-5">
          <div>
            <p className="eyebrow">现货目录 / Catalog</p>
            <h2 className="mt-3 text-3xl font-black tracking-tight">本期可下单商品</h2>
          </div>
          <div className="flex items-center gap-4">
            <Link
              href="/shop"
              className="hidden rounded-full bg-ink px-4 py-2 font-mono text-[11px] font-bold uppercase tracking-[0.14em] text-white transition-colors hover:bg-accent sm:inline-block"
            >
              进入店铺
            </Link>
            <Link
              href="/products"
              className="font-mono text-[11px] uppercase tracking-[0.16em] text-slate hover:text-accent"
            >
              查看全部 →
            </Link>
          </div>
        </div>

        {products.length ? (
          <div className="mt-8 grid grid-cols-2 gap-3 sm:gap-4 md:grid-cols-3 lg:grid-cols-4">
            {products.map((product) => (
              <ProductCard key={product.id} product={product} />
            ))}
          </div>
        ) : (
          <p className="mt-10 border border-line bg-mist px-6 py-10 text-sm text-slate">
            目录暂无商品。请在 Medusa Admin 中发布商品后再访问。
          </p>
        )}
      </section>

      <section id="flow" className="bg-steel py-20 text-white sm:py-24">
        <div className="shell">
          <p className="font-mono text-[11px] uppercase tracking-[0.24em] text-white/45">
            履约流程 / Order Flow
          </p>
          <h2 className="mt-4 max-w-2xl text-3xl font-black tracking-tight sm:text-4xl">
            一次下单，三个系统接力，单据不重不漏
          </h2>

          <div className="mt-14 grid gap-px bg-white/10 md:grid-cols-3">
            {FLOW.map((item) => (
              <div key={item.step} className="bg-steel p-7">
                <span className="font-mono text-xs text-accent">{item.step}</span>
                <h3 className="mt-8 text-lg font-semibold">{item.title}</h3>
                <p className="mt-3 text-sm leading-relaxed text-white/55">{item.body}</p>
              </div>
            ))}
          </div>

          <div className="mt-14 flex flex-col gap-4 border-t border-white/10 pt-8 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-sm text-white/55">
              所有写接口幂等，订单以 channelOrderId 对齐 OFBiz 销售订单。
            </p>
            <Link href="/products" className="btn-primary self-start sm:self-auto">
              开始选型
            </Link>
          </div>
        </div>
      </section>
    </>
  )
}

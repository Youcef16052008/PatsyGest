import Link from 'next/link';
import { cakeDayLabel, ownerDayPlan, productionDayLabel, type DayCake } from '@/lib/owner-day';
import { dinars, dateLisible, plusJours, type ProductionItem, type StockArticle, type StockLot, type VentesJour } from '@/lib/workspace-data';
import { Tr } from './locale-provider';
import { Icon } from './workspace-icons';

export default function OwnerDayOverview({ nom, shop, today, articles, lots, cakes, orders, series, creditsDa, creditsAvailable, section = 'full' }: {
  nom: string; shop: string; today: string; articles: StockArticle[] | null; lots: StockLot[] | null;
  cakes: DayCake[] | null; orders: ProductionItem[] | null; series: VentesJour[] | null;
  creditsDa: number; creditsAvailable: boolean;
  section?: 'full' | 'header' | 'planning';
}) {
  const plan = ownerDayPlan({ today, articles, lots, cakes, orders, creditsDa, creditsAvailable, salesAvailable: series !== null });
  const salesToday = series?.find(day => day.day === today);
  const incomplete = !articles || !lots || !cakes || !orders || !series || !creditsAvailable;
  const activeCakesCount = cakes ? cakes.filter(c => c.statut !== 'livre' && c.statut !== 'annule').length : null;
  const showHeader = section === 'full' || section === 'header';
  const showDuplicateMetrics = section === 'full';
  const showPlanning = section === 'full' || section === 'planning';
  return <>
    {showHeader && (
    <header className={`pg-owner-heading ${section === "header" ? "pg-owner-heading-compact" : ""}`}>
      <div className="pg-owner-hero-copy">
        <p className="pg-owner-eyebrow"><span aria-hidden="true"/> <Tr fr="Votre atelier au quotidien" ar="محلك ومخبرك اليومي" /></p>
        <h1><Tr fr="Bonjour" ar="مرحباً" /> {nom}<span className="pg-owner-greeting-dot">.</span></h1>
        <p className="pg-owner-hero-description"><Tr fr="Pilotage en direct de vos marges, ventes, production et stocks." ar="متابعة مباشرة للهوامش والمبيعات والإنتاج والمخزون." en="Live view of your margins, sales, production, and stock." /></p>
        <p className="pg-owner-date"><Icon name="calendar" size={15}/> <span>{shop} · {dateLisible(today, 'full')}</span></p>
        <div className="mt-4 flex flex-wrap items-center gap-2.5">
          <Link href="/caisse" className="pg-button !min-h-[42px] !py-2" data-tour="hero-primary-cta">
            <Icon name="receipt" size={16}/> <Tr fr="Ouvrir la caisse" ar="فتح الصندوق" /> <Icon name="arrow" size={15}/>
          </Link>
          <Link href="/cake-design" className="pg-button pg-button-secondary !min-h-[42px] !py-2">
            <Icon name="cake" size={16}/> <Tr fr="Nouvelle commande" ar="طلبية جديدة" />
          </Link>
          <Link href="/stocks#nouvel-article" className="pg-button pg-button-secondary !min-h-[42px] !py-2">
            <Icon name="box" size={16}/> <Tr fr="Noter un achat / stock" ar="تسجيل مصروف / مخزون" />
          </Link>
          <a href="#cloture-du-soir" className="pg-button pg-button-secondary !min-h-[42px] !py-2">
            <Icon name="check" size={16}/> <Tr fr="Fermer la caisse du soir" ar="إغلاق صندوق المساء" />
          </a>
        </div>
      </div>
    </header>
    )}

    {showDuplicateMetrics && (
    <section className="grid gap-3 sm:grid-cols-3" aria-label="Chiffres clés du jour">
      <Link href="/caisse" className="pg-card pg-metric">
        <div>
          <span><Tr fr="Ventes du jour" ar="مبيعات اليوم" /></span>
          <span className="pg-emblem"><Icon name="trend" size={18}/></span>
        </div>
        <strong>{salesToday ? dinars(salesToday.ttc, false) : series ? dinars(0, false) : '—'}</strong>
        <small>
          {salesToday
            ? <>{salesToday.tickets} <Tr fr={salesToday.tickets > 1 ? 'tickets' : 'ticket'} ar={salesToday.tickets > 1 ? 'تذاكر' : 'تذكرة'} /></>
            : <Tr fr="Aucune vente aujourd’hui" ar="لا مبيعات اليوم" />}
        </small>
      </Link>
      <Link href="/cake-design" className="pg-card pg-metric">
        <div>
          <span><Tr fr="Commandes à livrer" ar="طلبيات للتسليم" /></span>
          <span className="pg-emblem" style={{ background: 'var(--pg-violet-bg)', color: 'var(--pg-violet-ink)' }}><Icon name="cake" size={18}/></span>
        </div>
        <strong>{activeCakesCount === null ? '—' : activeCakesCount}</strong>
        <small>
          <Tr fr={`${plan.tomorrowCakes.length} prévue(s) demain`} ar={`${plan.tomorrowCakes.length} مبرمجة للغد`} />
        </small>
      </Link>
      <Link href="#cloture-du-soir" className="pg-card pg-metric">
        <div>
          <span><Tr fr="Crédits à récupérer" ar="ديون للاسترجاع (الكريدي)" /></span>
          <span className="pg-emblem" style={{ background: creditsDa > 0 ? 'var(--pg-warn-bg)' : 'var(--pg-ok-bg)', color: creditsDa > 0 ? 'var(--pg-warn-ink)' : 'var(--pg-ok-ink)' }}>
            <Icon name="book" size={18}/>
          </span>
        </div>
        <strong>{creditsAvailable ? dinars(creditsDa, false) : '—'}</strong>
        <small><Tr fr="Carnet clients & cafés" ar="دفتر الزبائن والمقاهي" /></small>
      </Link>
    </section>
    )}

    {showPlanning && (
    <div className="pg-owner-overview">
      <section className="pg-card pg-card-pad pg-owner-priorities" aria-labelledby="owner-today" data-tour="owner-priorities">
        <div className="pg-owner-section-heading">
          <div className="pg-owner-section-title">
            <span className="pg-owner-section-icon"><Icon name="sun" size={20}/></span>
            <div>
              <p className="pg-kicker"><Tr fr="Vos priorités" ar="أولويات اليوم" /></p>
              <h2 id="owner-today"><Tr fr="Aujourd’hui" ar="اليوم" /></h2>
            </div>
          </div>
          {salesToday && (
            <div className="pg-owner-sales">
              <span className="pg-owner-sales-label"><Tr fr="Ventes enregistrées" ar="المبيعات المسجلة" /> <Icon name="trend" size={15}/></span>
              <strong>{dinars(salesToday.ttc, false)}</strong>
              <small>{salesToday.tickets} <Tr fr={salesToday.tickets > 1 ? 'tickets' : 'ticket'} ar={salesToday.tickets > 1 ? 'تذاكر' : 'تذكرة'} /></small>
            </div>
          )}
        </div>
        {plan.actions.length ? <ol className="pg-owner-actions">{plan.actions.slice(0, 3).map((item, index) => <li key={item.id}>
          <span className="pg-owner-action-number" data-urgent={item.urgent}>{index + 1}</span>
          <div><h3><Tr fr={item.title} ar={item.title} /></h3><p><Tr fr={item.explanation} ar={item.explanation} /></p><Link className="pg-text-link" href={item.href}><Tr fr={item.action} ar={item.action} /> <Icon name="arrow" size={15}/></Link></div>
        </li>)}</ol> : <p className="pg-owner-empty">{incomplete ? <Tr fr="Certaines informations ne sont pas disponibles. Consultez les modules concernés." ar="بعض المعلومات غير متوفرة حالياً." /> : <Tr fr="Aucune action prioritaire détectée dans les données disponibles." ar="كل الأمور مستقرة اليوم، لا توجد تنبيهات." />}</p>}
        {plan.actions.length > 3 && <div className="pg-owner-other-actions"><p><Tr fr="Autres points à suivre" ar="نقاط أخرى للمتابعة" /></p><ul>{plan.actions.slice(3).map(item => <li key={item.id}><Link href={item.href}><Tr fr={item.title} ar={item.title} /> <Icon name="arrow" size={14}/></Link></li>)}</ul></div>}
        {plan.actions.length > 0 && incomplete && <p className="pg-muted pg-owner-more"><Tr fr="Certaines données sont indisponibles : cette liste peut être incomplète." ar="بعض البيانات غير متوفرة: قد تكون القائمة غير مكتملة." /></p>}
      </section>
      <section className="pg-card pg-card-pad pg-owner-tomorrow" aria-labelledby="owner-tomorrow">
        <div className="pg-owner-section-title">
          <span className="pg-owner-section-icon pg-owner-section-icon-tomorrow"><Icon name="calendar" size={20}/></span>
          <div>
            <p className="pg-kicker"><Tr fr="Anticiper" ar="التحضير المسبق" /></p>
            <h2 id="owner-tomorrow"><Tr fr="Préparer demain" ar="تحضير الغد" /></h2>
          </div>
        </div>
        <p className="pg-owner-tomorrow-date">{dateLisible(plusJours(today, 1), 'full')}</p>
        {cakes === null ? <p className="pg-owner-tomorrow-row"><Tr fr="Commandes indisponibles." ar="الطلبيات غير متوفرة." /></p> : <div className="pg-owner-tomorrow-row">
          <span className="pg-owner-tomorrow-icon"><Icon name="cake" size={19}/></span>
          <div>
            <strong><Tr fr={`${plan.tomorrowCakes.length} commande${plan.tomorrowCakes.length > 1 ? 's' : ''} pour demain`} ar={`${plan.tomorrowCakes.length} طلبية للغد`} /></strong>
            <p>{plan.tomorrowCakes.length ? <><Tr fr="Vérifiez la préparation et le retrait :" ar="تحقق من التحضير والتسليم:" /> {plan.tomorrowCakes.slice(0, 2).map(cakeDayLabel).join(', ')}{plan.tomorrowCakes.length > 2 ? '…' : ''}.</> : <Tr fr="Aucune commande prévue demain dans la liste chargée." ar="لا توجد طلبيات مبرمجة للغد." />}</p>
            <Link className="pg-text-link" href="/cake-design"><Tr fr="Voir les commandes" ar="عرض الطلبيات" /> <Icon name="arrow" size={15}/></Link>
          </div>
        </div>}
        {orders === null ? <p className="pg-owner-tomorrow-row"><Tr fr="Planning de production indisponible." ar="تخطيط الإنتاج غير متوفر." /></p> : <div className="pg-owner-tomorrow-row">
          <span className="pg-owner-tomorrow-icon"><Icon name="grain" size={19}/></span>
          <div>
            <strong><Tr fr={`${plan.tomorrowOrders.length} fournée${plan.tomorrowOrders.length > 1 ? 's' : ''} prévue${plan.tomorrowOrders.length > 1 ? 's' : ''}`} ar={`${plan.tomorrowOrders.length} دفعة إنتاج مبرمجة`} /></strong>
            <p>{plan.tomorrowOrders.length ? <><Tr fr="Confirmez les quantités et les ingrédients :" ar="تأكد من الكميات والمواد الأولية:" /> {plan.tomorrowOrders.slice(0, 2).map(productionDayLabel).join(', ')}{plan.tomorrowOrders.length > 2 ? '…' : ''}.</> : <Tr fr="Vérifiez le planning et préparez les ingrédients nécessaires." ar="راجع التخطيط وحضّر المكونات اللازمة." />}</p>
            <Link className="pg-text-link" href="/production"><Tr fr="Voir la production" ar="عرض الإنتاج" /> <Icon name="arrow" size={15}/></Link>
          </div>
        </div>}
      </section>
    </div>
    )}
  </>;
}

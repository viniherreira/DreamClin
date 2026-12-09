'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Check, Sparkles } from 'lucide-react';
import {
  bundleSavingsCents,
  parseProduct,
  planFeatures,
  productAvailable,
  productPriceCents,
  PRODUCT_INFO,
  PRODUCTS,
  signUpHref,
  tierPitch,
  type Product,
} from '@/lib/products';
import { discountLabel, periodTotalCents, planForTerm, SHOWCASE_TERM, TERMS, type TermMonths } from '@/lib/terms';
import type { PublicPlan } from './pricing-section';

/**
 * Os cartões de preço da página de vendas, com a chave Completo / Agenda / CRM
 * e a do prazo (3, 6 ou 12 meses; não há plano mensal). Os números vêm do banco
 * (os mesmos da tela de Plano), já com o desconto do prazo; o botão de cada
 * cartão leva ao cadastro com o plano e o prazo escolhidos, e o teste começa nele.
 */

const brl = (cents: number) =>
  (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 });

export function PricingPlans({ plans }: { plans: PublicPlan[] }) {
  const [produto, setProduto] = useState<Product>('COMPLETO');
  const [prazo, setPrazo] = useState<TermMonths>(SHOWCASE_TERM);

  // "Ver planos do CRM" lá em cima chega aqui como #planos-crm: abre na chave certa.
  useEffect(() => {
    const ler = () => {
      const p = parseProduct(window.location.hash.replace(/^#planos-/, ''));
      if (p) setProduto(p);
    };
    ler();
    window.addEventListener('hashchange', ler);
    return () => window.removeEventListener('hashchange', ler);
  }, []);

  const visiveis = plans.filter((p) => productAvailable(p, produto));

  return (
    <>
      <fieldset className="pick-box">
        <legend className="sr-only">Produto</legend>
        <div className="pick">
          {PRODUCTS.map((p) => (
            <label key={p}>
              <input type="radio" name="produto" checked={produto === p} onChange={() => setProduto(p)} />
              <span>{PRODUCT_INFO[p].name}</span>
            </label>
          ))}
        </div>
        <p className="tagline" aria-live="polite">{PRODUCT_INFO[produto].tagline}</p>
      </fieldset>

      <fieldset className="pick-box term-box">
        <legend>Prazo do plano</legend>
        <div className="pick term">
          {TERMS.map((t) => (
            <label key={t.months}>
              <input type="radio" name="prazo" checked={prazo === t.months} onChange={() => setPrazo(t.months)} />
              <span>
                {t.months} meses{discountLabel(t) ? <em> −{discountLabel(t)}</em> : null}
              </span>
            </label>
          ))}
        </div>
      </fieldset>

      <ul className="plans">
        {visiveis.map((plan, index) => {
          const featured = index === 1;
          // O plano com os preços por mês do prazo escolhido.
          const noPrazo = planForTerm(plan, prazo);
          const porMes = productPriceCents(noPrazo, produto);
          const economia = produto === 'COMPLETO' ? bundleSavingsCents(noPrazo) : 0;
          const nome = `${PRODUCT_INFO[produto].name} ${plan.name}`;
          return (
            <li key={plan.tier}>
              <article aria-labelledby={`plano-${plan.tier}`} className={`plan${featured ? ' top' : ''}`}>
                {featured && (
                  <span className="flag">
                    <Sparkles className="ic" aria-hidden="true" /> Mais escolhido
                  </span>
                )}
                <h3 id={`plano-${plan.tier}`}>{nome}</h3>
                <p className="pit">{tierPitch(plan, produto)}</p>
                <p className="val num">
                  {brl(porMes)} <small>/mês</small>
                </p>
                <p className="per" aria-live="polite">
                  {brl(periodTotalCents(porMes, prazo))} a cada {prazo} meses
                </p>
                <p className="sav">
                  {economia > 0 ? `Economize ${brl(economia)}/mês frente a Agenda + CRM separados` : 'Depois do teste grátis'}
                </p>
                <ul>
                  {planFeatures(noPrazo, produto).map((f) => (
                    <li key={f}>
                      <Check className="ic" aria-hidden="true" />
                      <span>{f}</span>
                    </li>
                  ))}
                </ul>
                <Link href={signUpHref(produto, plan.tier, prazo)} className={`btn ${featured ? 'btn-mint' : 'btn-glass'}`}>
                  Testar grátis<span className="sr-only"> o {nome}</span>
                </Link>
              </article>
            </li>
          );
        })}
      </ul>
    </>
  );
}

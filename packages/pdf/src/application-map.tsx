import React from 'react';
import { Circle, Document, G, Page, Path, Svg, Text, View } from '@react-pdf/renderer';
import { color, DocFooter, DocHeader, s, Signature, type ClinicInfo } from './theme';

/**
 * Mapa de aplicação: os desenhos marcados, a tabela dos pontos, o total de cada
 * lote e a assinatura do profissional. Os traços vêm prontos de quem chama, os
 * mesmos da tela.
 */
export interface ApplicationMapProps {
  clinic: ClinicInfo;
  title: string;
  patient: string;
  patientCode: string;
  date: string;
  /** Rascunho sai marcado, para não ser confundido com o registro final. */
  draft: boolean;
  professional?: { name: string; registration?: string };
  views: { label: string; width: number; height: number; paths: { d: string; kind: 'shape' | 'line' }[]; points: { n: number; x: number; y: number; radius: number | null; color: string }[] }[];
  points: { n: number; color: string; region: string; product: string; lot: string; quantity: string; detail: string }[];
  totals: { product: string; lot: string; quantity: string }[];
  notes?: string;
  issuedAt: string;
}

const COLS = [
  { key: 'n', label: 'Nº', width: '6%' },
  { key: 'region', label: 'Região', width: '27%' },
  { key: 'product', label: 'Produto', width: '22%' },
  { key: 'lot', label: 'Lote', width: '13%' },
  { key: 'quantity', label: 'Quantidade', width: '12%' },
  { key: 'detail', label: 'Plano, técnica e nota', width: '20%' },
] as const;

export function ApplicationMapDocument({ clinic, title, patient, patientCode, date, draft, professional, views, points, totals, notes, issuedAt }: ApplicationMapProps) {
  const altura = views.length > 2 ? 190 : 280;
  return (
    <Document title={`${title} · ${patient}`} author={clinic.name} language="pt-BR">
      <Page size="A4" style={s.page}>
        <DocHeader clinic={clinic} kind={draft ? 'Mapa de aplicação (rascunho)' : 'Mapa de aplicação'} code={patientCode} meta={[{ label: 'Data', value: date }]} />
        <Text style={{ fontSize: 14, fontFamily: 'Helvetica-Bold', color: color.ink }}>{title}</Text>
        <Text style={{ fontSize: 9.5, color: color.muted, marginTop: 3, marginBottom: 10 }}>Paciente: {patient}</Text>

        <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center' }}>
          {views.map((v) => {
            const raio = v.width * 0.024;
            const w = (altura * v.width) / v.height;
            return (
              <View key={v.label} wrap={false} style={{ alignItems: 'center', marginHorizontal: 10, marginBottom: 10 }}>
                <View style={{ width: w, height: altura }}>
                  <Svg viewBox={`0 0 ${v.width} ${v.height}`} style={{ width: w, height: altura }}>
                    {v.paths.map((p, i) => (
                      <Path key={i} d={p.d} fill={p.kind === 'shape' ? color.soft : 'none'} stroke={color.muted} strokeWidth={p.kind === 'shape' ? 1.6 : 1} />
                    ))}
                    {v.points.map((p) => (
                      <G key={p.n}>
                        {p.radius !== null && <Circle cx={(p.x / 1000) * v.width} cy={(p.y / 1000) * v.height} r={(p.radius / 1000) * v.width} fill={p.color} fillOpacity={0.18} stroke={p.color} strokeWidth={1} />}
                        <Circle cx={(p.x / 1000) * v.width} cy={(p.y / 1000) * v.height} r={raio} fill={p.color} stroke="#ffffff" strokeWidth={1} />
                      </G>
                    ))}
                  </Svg>
                  {/* O número vai por cima do desenho: texto dentro do Svg não centraliza no react-pdf. */}
                  {v.points.map((p) => (
                    <Text key={p.n} style={{ position: 'absolute', left: (p.x / 1000) * w - 8, top: (p.y / 1000) * altura - 3.2, width: 16, textAlign: 'center', fontSize: 5.5, fontFamily: 'Helvetica-Bold', color: '#ffffff' }}>
                      {p.n}
                    </Text>
                  ))}
                </View>
                <Text style={{ fontSize: 8, color: color.muted, marginTop: 3 }}>{v.label}</Text>
              </View>
            );
          })}
        </View>

        <View style={{ flexDirection: 'row', borderBottomWidth: 0.75, borderBottomColor: color.faint, paddingBottom: 3, marginTop: 4 }} minPresenceAhead={40}>
          {COLS.map((c) => (
            <Text key={c.key} style={{ ...s.label, width: c.width, marginBottom: 0 }}>
              {c.label}
            </Text>
          ))}
        </View>
        {points.map((p) => (
          <View key={p.n} wrap={false} style={{ flexDirection: 'row', paddingVertical: 4, borderBottomWidth: 0.5, borderBottomColor: color.line }}>
            {COLS.map((c) => (
              <Text key={c.key} style={{ width: c.width, paddingRight: 6, fontSize: 8.5, ...(c.key === 'n' ? { fontFamily: 'Helvetica-Bold', color: p.color } : {}) }}>
                {String(p[c.key] || '-')}
              </Text>
            ))}
          </View>
        ))}

        <View wrap={false} style={{ ...s.box, marginTop: 12 }}>
          <Text style={s.sectionTitle}>Total por lote</Text>
          {totals.map((t) => (
            <View key={`${t.product}${t.lot}`} style={{ flexDirection: 'row', justifyContent: 'space-between', marginBottom: 2 }}>
              <Text>
                {t.product}, lote {t.lot}
              </Text>
              <Text style={s.bold}>{t.quantity}</Text>
            </View>
          ))}
        </View>

        {notes ? (
          <View style={{ marginTop: 12 }}>
            <Text style={s.sectionTitle}>Observações</Text>
            <Text style={{ lineHeight: 1.5 }}>{notes}</Text>
          </View>
        ) : null}

        <View wrap={false} style={{ alignItems: 'center', marginTop: 18 }}>
          <Signature title={professional?.name ?? 'Profissional responsável'} lines={[professional?.registration]} width={240} />
        </View>
        <DocFooter clinic={clinic} issuedAt={issuedAt} />
      </Page>
    </Document>
  );
}

import { blocos, trechos } from './formato';

function Linha({ texto }: { texto: string }) {
  return (
    <>
      {trechos(texto).map((t, i) => (t.negrito ? <strong key={i}>{t.texto}</strong> : <span key={i}>{t.texto}</span>))}
    </>
  );
}

/** A resposta do assistente com negrito, listas e tabelas; tudo montado como elementos da tela, nunca como HTML do modelo. */
export function TextoFormatado({ texto }: { texto: string }) {
  return (
    <div className="space-y-2">
      {blocos(texto).map((b, i) => {
        if (b.tipo === 'titulo')
          return (
            <p key={i} className="font-semibold">
              <Linha texto={b.texto} />
            </p>
          );
        if (b.tipo === 'lista') {
          const Tag = b.ordenada ? 'ol' : 'ul';
          return (
            <Tag key={i} className={`${b.ordenada ? 'list-decimal' : 'list-disc'} space-y-0.5 pl-5`}>
              {b.itens.map((it, j) => (
                <li key={j}>
                  <Linha texto={it} />
                </li>
              ))}
            </Tag>
          );
        }
        if (b.tipo === 'tabela')
          return (
            <div key={i} className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr>
                    {b.cabecalho.map((c, j) => (
                      <th key={j} scope="col" className="border-b px-2 py-1 font-semibold">
                        <Linha texto={c} />
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {b.linhas.map((l, j) => (
                    <tr key={j}>
                      {l.map((c, k) => (
                        <td key={k} className="border-b px-2 py-1 align-top">
                          <Linha texto={c} />
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          );
        return (
          <p key={i} className="whitespace-pre-line">
            <Linha texto={b.texto} />
          </p>
        );
      })}
    </div>
  );
}

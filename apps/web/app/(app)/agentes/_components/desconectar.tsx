'use client';

import { useState } from 'react';
import { desconectar } from '../actions';
import { Confirmar } from './confirmar';

export function Desconectar() {
  const [erro, setErro] = useState('');

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
      <p role="alert" className="text-sm text-destructive">
        {erro}
      </p>
      <Confirmar
        gatilho="Desconectar do riaflo"
        classe="btn-outline btn-md ml-auto"
        titulo="Desconectar a clínica do riaflo?"
        descricao="Os agentes perdem o acesso à clínica, o assistente para de responder e os pedidos pendentes são cancelados."
        confirmar="Desconectar"
        aoConfirmar={desconectar}
        aoTerminar={(r) => (r.ok ? window.location.assign('/dashboard') : setErro(r.erro))}
      />
    </div>
  );
}

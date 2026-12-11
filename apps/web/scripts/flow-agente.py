"""Agente de teste do conector: faz o trabalho de agenda só pelo MCP do Flow.

Roda onde houver o SDK `mcp` e o Flow no ar (veja docs/roteiro-flow-local.md).
Cria um agente com as leituras e três ações liberadas e o cancelamento com
aprovação. Só para clínica de teste, com dados fictícios.

Variáveis: FLOW_ADMIN_KEY (da clínica), FLOW_URL (http://localhost:8000),
PACIENTE (nome a procurar), ESPERAR (segundos esperando a decisão; 0 = não espera).
"""

import asyncio
import json
import os
import uuid
from datetime import date, timedelta

import httpx
import httpx2
from mcp import Client
from mcp.client.streamable_http import streamable_http_client

FLOW = os.environ.get("FLOW_URL", "http://localhost:8000")
SLUG = "dreamclin"
LEITURAS = (
    "listar_profissionais", "listar_procedimentos", "agenda_do_dia", "buscar_paciente",
    "horarios_livres", "agendamentos_do_paciente",
)
LIBERADAS = ("criar_agendamento", "remarcar_agendamento", "confirmar_agendamento")
COM_APROVACAO = "cancelar_agendamento"


async def main() -> None:
    admin = {"Authorization": f"Bearer {os.environ['FLOW_ADMIN_KEY']}"}
    run = uuid.uuid4().hex[:6]
    rules = [{"tool": f"{SLUG}.{t}", "mode": "allow"} for t in (*LEITURAS, *LIBERADAS)]
    rules.append({"tool": f"{SLUG}.{COM_APROVACAO}", "mode": "approval"})

    async with httpx.AsyncClient(base_url=FLOW, headers=admin, timeout=60) as rest:
        made = await rest.post("/v1/agents", json={"name": f"agente-de-teste-{run}", "rules": rules})
        made.raise_for_status()
        key = {"Authorization": f"Bearer {made.json()['key']}"}
        async with httpx2.AsyncClient(headers=key, timeout=60) as http:
            async with Client(streamable_http_client(f"{FLOW}/mcp/", http_client=http)) as mcp:
                await scenario(mcp, run)

        audit = (await rest.get("/v1/audit/verify")).json()
        assert audit["ok"] is True, audit
        print(f"Auditoria íntegra: {audit['checked']} registros conferidos")


async def scenario(mcp: Client, run: str) -> None:
    async def call(tool: str, **args):
        args.setdefault("reason", f"teste do roteiro {run}")
        result = await mcp.call_tool(f"{SLUG}__{tool}", args)
        text = result.content[0].text
        if result.is_error:
            raise RuntimeError(f"{tool}: {text}")
        return json.loads(text)

    async def done(tool: str, **args):
        answer = await call(tool, **args)
        assert answer["action"]["status"] == "succeeded", f"{tool}: {answer}"
        return answer

    names = {t.name for t in (await mcp.list_tools()).tools}
    expected = {f"{SLUG}__{t}" for t in (*LEITURAS, *LIBERADAS, COM_APROVACAO)}
    assert expected <= names, f"faltam ferramentas: {expected - names}"
    print(f"1. O agente vê {len(expected)} ferramentas da agenda")

    people = (await done("listar_profissionais"))["data"]
    assert people["profissionais"], "a clínica de teste não tem profissional"
    pro = next((p for p in people["profissionais"] if p["nome"] == "Dra. Teste"), people["profissionais"][0])
    where = {} if len(people["unidades"]) == 1 else {"unidadeId": people["unidades"][0]["id"]}
    found = (await done("buscar_paciente", nome=os.environ.get("PACIENTE", "Joana")))["data"]["pacientes"]
    assert found, "paciente de teste não encontrado"
    patient = found[0]
    assert set(patient) == {"id", "nome", "numero"}, f"campos a mais: {set(patient)}"
    print(f"2. {len(people['profissionais'])} profissional(is); paciente de teste encontrado")

    day = date.today() + timedelta(days=1)
    for _ in range(30):
        hours = (await done("horarios_livres", profissionalId=pro["id"], data=day.isoformat(), **where,
                            reason=f"teste {run} {day}"))["data"]["horarios"]
        if len(hours) >= 2:
            break
        day += timedelta(days=1)
    else:
        raise AssertionError("nenhum dia com dois horários livres nos próximos 30")
    first, second = hours[0], hours[1]
    print(f"3. Horários livres em {day}: {len(hours)}")

    booking = dict(pacienteId=patient["id"], profissionalId=pro["id"], data=day.isoformat(), hora=first, **where)
    made = await done("criar_agendamento", **booking)
    appointment = made["data"]["id"]
    print(f"4. {made['action']['summary']}")

    again = await call("criar_agendamento", **booking)
    assert again.get("duplicate") is True and again["action"]["id"] == made["action"]["id"], again
    print("5. Mesmo pedido de novo: o riaflo não marcou duas vezes")

    taken = await call("criar_agendamento", **booking, idempotency_key=f"outra-{run}")
    assert taken["action"]["status"] == "failed", taken
    print(f"6. Outro pedido no mesmo horário: recusado ({taken['action']['result']['error']['code']})")

    await done("listar_procedimentos")
    agenda = (await done("agenda_do_dia", data=day.isoformat()))["data"]["agendamentos"]
    assert any(a["id"] == appointment for a in agenda), "o marcado não está na agenda do dia"
    mine = (await done("agendamentos_do_paciente", pacienteId=patient["id"]))["data"]["agendamentos"]
    assert any(a["id"] == appointment and a["hora"] == first for a in mine), mine
    moved = await done("remarcar_agendamento", agendamentoId=appointment, data=day.isoformat(), hora=second)
    print(f"7. {moved['action']['summary']}")
    confirmed = await done("confirmar_agendamento", agendamentoId=appointment)
    print(f"8. {confirmed['action']['summary']}")

    pending = await call("cancelar_agendamento", agendamentoId=appointment, motivo="teste do roteiro")
    assert pending["action"]["status"] == "pending_approval", pending
    action_id = pending["action"]["id"]
    print(f"9. Cancelamento esperando a decisão do dono: {action_id}")

    deadline = int(os.environ.get("ESPERAR", "0"))
    for _ in range(deadline // 5):
        await asyncio.sleep(5)
        seen = json.loads((await mcp.call_tool("get_action", {"action_id": action_id})).content[0].text)
        if seen["action"]["status"] != "pending_approval":
            print(f"10. Decisão: {seen['action']['status']} - {seen['action'].get('summary')}")
            return


if __name__ == "__main__":
    asyncio.run(main())

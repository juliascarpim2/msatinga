// AUMENTA LIMITE DE PROCESSOS
require('events').EventEmitter.defaultMaxListeners = 50;

console.log("=================================================");
console.log("✅ MARINGÁ V17: SEGURANÇA MÁXIMA + ANTI-BLOQUEIO");
console.log("=================================================");

const express = require('express');
const http = require('http');
const { Server } = require("socket.io");
const { Client, LocalAuth, MessageMedia } = require('whatsapp-web.js');
const fs = require('fs');

const PORTA = 3001; // PORTA DE MARINGÁ

// ⏱️ CONFIGURAÇÃO DE TEMPO (SEGUNDOS)
const TEMPO_MINIMO = 45; 
const TEMPO_MAXIMO = 320; 

const MSG_PADRAO = "Olá! Tudo bem?"; 

// ⚙️ EQUIPE MARINGÁ
const EQUIPE = [
    { id: 'dani',     nome: '👤 DANI (CLT)',        msg: MSG_PADRAO, arquivo: '' },
    { id: 'joyce',    nome: '👤 JOYCE (Consignado)', msg: MSG_PADRAO, arquivo: 'foto_joyce.jpg' },
    { id: 'kailany',  nome: '👤 KAILANY (Consignado)',msg: MSG_PADRAO, arquivo: 'video.mp4' },
    { id: 'kawana',   nome: '👤 KAWANA (Misto)',     msg: MSG_PADRAO, arquivo: '' }
];

const ARQUIVO_DB = 'banco_dados.json'; 
const app = express();
const server = http.createServer(app);
const io = new Server(server);
app.use(express.static('public'));
app.get('/equipe', (req, res) => res.json(EQUIPE));

let clientes = {}; 
let dadosAuditoria = {}; 
let statusGeral = {}; 
const obterDataHoje = () => new Date().toLocaleDateString('pt-BR');

if (fs.existsSync(ARQUIVO_DB)) {
    try {
        const raw = fs.readFileSync(ARQUIVO_DB);
        const salvo = JSON.parse(raw);
        if (salvo._dataControle !== obterDataHoje()) {
            inicializarZerado();
        } else {
            EQUIPE.forEach(agente => {
                if (salvo[agente.id]) {
                    dadosAuditoria[agente.id] = salvo[agente.id];
                    dadosAuditoria[agente.id].rodando = false; 
                    dadosAuditoria[agente.id].parou = false;
                } else {
                    dadosAuditoria[agente.id] = { enviados: [], respostas: [], falhas: [], logs: [], parou: false, rodando: false };
                }
                statusGeral[agente.id] = 'OFFLINE';
            });
            dadosAuditoria._dataControle = obterDataHoje();
        }
    } catch (e) { inicializarZerado(); }
} else { inicializarZerado(); }

function inicializarZerado() {
    dadosAuditoria = {}; 
    EQUIPE.forEach(agente => {
        dadosAuditoria[agente.id] = { enviados: [], respostas: [], falhas: [], logs: [], parou: false, rodando: false };
        statusGeral[agente.id] = 'OFFLINE';
    });
    dadosAuditoria._dataControle = obterDataHoje(); 
    salvarBanco();
}

function salvarBanco() { try { dadosAuditoria._dataControle = obterDataHoje(); fs.writeFileSync(ARQUIVO_DB, JSON.stringify(dadosAuditoria, null, 2)); } catch (e) {} }

function logAgente(idAgente, msg) {
    const linha = `[${new Date().toLocaleTimeString()}] ${msg}`;
    console.log(`[${idAgente}] ${msg}`);
    if (!dadosAuditoria[idAgente].logs) dadosAuditoria[idAgente].logs = [];
    dadosAuditoria[idAgente].logs.push(linha);
    if (dadosAuditoria[idAgente].logs.length > 50) dadosAuditoria[idAgente].logs.shift(); 
    io.emit('log', { id: idAgente, msg: msg });
    salvarBanco();
}

function atualizarDashboard(idAgente) {
    if(!dadosAuditoria[idAgente]) return;
    io.emit('atualizarDados', {
        id: idAgente,
        dados: { enviados: dadosAuditoria[idAgente].enviados.length, respostas: dadosAuditoria[idAgente].respostas.length, falhas: dadosAuditoria[idAgente].falhas.length }
    });
}

setInterval(() => {
    EQUIPE.forEach(agente => {
        let cor = '#333'; 
        if (statusGeral[agente.id] === 'CONECTADO') cor = '#00c853'; 
        else if (statusGeral[agente.id] === 'DISPARANDO') cor = '#2979ff'; 
        else if (statusGeral[agente.id] && statusGeral[agente.id].includes('❌')) cor = '#ff1744'; 

        io.emit('status', { id: agente.id, status: statusGeral[agente.id] || 'OFFLINE', cor: cor });
    });
}, 2000);

function iniciarCliente(idAgente) {
    if (clientes[idAgente]) return;
    statusGeral[idAgente] = 'INICIALIZANDO...';
    io.emit('status', { id: idAgente, status: 'INICIALIZANDO...', cor: '#2979ff' });

    const client = new Client({
        authStrategy: new LocalAuth({ clientId: idAgente }),
        puppeteer: { headless: false, args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage', '--disable-accelerated-2d-canvas', '--no-first-run', '--no-zygote', '--disable-gpu', '--disable-extensions', '--disable-infobars', '--disable-notifications', '--mute-audio'] }
    });

    client.on('qr', (qr) => { io.emit('qr', { id: idAgente, code: qr }); statusGeral[idAgente] = 'ESCANEIE O QR'; });
    client.on('ready', () => { io.emit('qr', { id: idAgente, code: null }); statusGeral[idAgente] = 'CONECTADO'; logAgente(idAgente, 'WhatsApp Conectado!'); });
    client.on('auth_failure', () => { statusGeral[idAgente] = 'ERRO AUTH'; });
    
    client.on('disconnected', (reason) => { 
        statusGeral[idAgente] = '❌ CAIU/RESTRIÇÃO'; 
        logAgente(idAgente, `🚨 ALERTA: WhatsApp desconectado! Motivo: ${reason}`);
        clientes[idAgente] = null; 
    });

    client.on('message', async (msg) => {
        if (msg.from.includes('@g.us') || msg.from.includes('status') || msg.fromMe) return;
        if (!['chat', 'audio', 'ptt', 'image', 'video', 'document', 'vcard'].includes(msg.type)) return;
        let numeroReal = msg.from.replace(/\D/g, ''); 
        let nomeCliente = msg._data.notifyName || "Cliente";
        if (!dadosAuditoria[idAgente]) return;
        const jaRespondeu = dadosAuditoria[idAgente].respostas.some(r => r.numero.includes(numeroReal) || numeroReal.includes(r.numero));
        if (!jaRespondeu) {
            dadosAuditoria[idAgente].respostas.push({ nome: nomeCliente, numero: numeroReal, texto: (msg.body || `[${msg.type}]`).replace(/;/g, ',').replace(/\n/g, ' '), hora: new Date().toLocaleTimeString() });
            salvarBanco(); atualizarDashboard(idAgente); logAgente(idAgente, `🔔 Nova Resposta: ${nomeCliente}`);
        }
    });

    client.initialize();
    clientes[idAgente] = client;
}

async function disparar(idAgente, listaNumeros, msgPersonalizadaSite) {
    const client = clientes[idAgente];
    if (!client) { logAgente(idAgente, '❌ Conecte antes!'); return; }
    if (dadosAuditoria[idAgente].rodando) { logAgente(idAgente, '⚠️ Já rodando.'); return; }

    dadosAuditoria[idAgente].rodando = true;
    dadosAuditoria[idAgente].parou = false;
    statusGeral[idAgente] = 'DISPARANDO';
    
    const agenteConfig = EQUIPE.find(a => a.id === idAgente);
    let TEXTO_FINAL = (msgPersonalizadaSite && msgPersonalizadaSite.length > 2) ? msgPersonalizadaSite : agenteConfig.msg;
    
    let ARQUIVO_ESPECIFICO = agenteConfig.arquivo; 
    if (ARQUIVO_ESPECIFICO && ARQUIVO_ESPECIFICO.length > 1) {
        if (fs.existsSync(ARQUIVO_ESPECIFICO)) logAgente(idAgente, `✅ Arquivo "${ARQUIVO_ESPECIFICO}" pronto.`);
        else logAgente(idAgente, `❌ ERRO: Não achei "${ARQUIVO_ESPECIFICO}". Enviando só texto.`);
    }

    logAgente(idAgente, `✉️ Iniciando... (Delay: ${TEMPO_MINIMO}s a ${TEMPO_MAXIMO}s)`);

    for (const [index, numero] of listaNumeros.entries()) {
        if (dadosAuditoria[idAgente].parou || statusGeral[idAgente].includes('❌')) { 
            logAgente(idAgente, '⛔ Parada de emergência (Pause ou Queda).'); 
            break; 
        }

        let limpo = numero.replace(/\D/g, ''); 
        let numeroFinal = '';
        if (limpo.length < 8) { dadosAuditoria[idAgente].falhas.push(numero); continue; }
        
        if (limpo.length === 8) numeroFinal = '55449' + limpo;
        else if (limpo.length === 9) numeroFinal = '5544' + limpo;
        else if (limpo.length === 10) numeroFinal = '55' + limpo.substring(0, 2) + '9' + limpo.substring(2);
        else if (limpo.length === 11) numeroFinal = '55' + limpo;
        else numeroFinal = limpo;

        if (dadosAuditoria[idAgente].enviados.includes(numeroFinal)) continue;

        logAgente(idAgente, `📤 Enviando (${index+1}): ${numeroFinal}`);
        let sucesso = false;

        try {
            const contato = await client.getNumberId(numeroFinal);
            if (contato) {
                if (ARQUIVO_ESPECIFICO && ARQUIVO_ESPECIFICO.length > 0 && fs.existsSync(ARQUIVO_ESPECIFICO)) {
                    const media = MessageMedia.fromFilePath(ARQUIVO_ESPECIFICO);
                    await client.sendMessage(contato._serialized, media, { caption: TEXTO_FINAL });
                } else {
                    await client.sendMessage(contato._serialized, TEXTO_FINAL);
                }
                dadosAuditoria[idAgente].enviados.push(numeroFinal);
                sucesso = true;
            } else { 
                logAgente(idAgente, `❌ Falha: Número inválido.`);
                dadosAuditoria[idAgente].falhas.push(numero); 
            }
            salvarBanco(); atualizarDashboard(idAgente);
        } catch (e) { 
            logAgente(idAgente, `Erro Envio: ${e.message}`);
            if(e.message && e.message.includes('Session closed')) {
                statusGeral[idAgente] = '❌ CAIU/RESTRIÇÃO';
            }
        }

        if (index < listaNumeros.length - 1) {
            const minMs = TEMPO_MINIMO * 1000;
            const maxMs = TEMPO_MAXIMO * 1000;
            let tempo = sucesso ? Math.floor(Math.random() * (maxMs - minMs) + minMs) : 2000;
            
            logAgente(idAgente, `⏳ Aguardando ${Math.floor(tempo/1000)}s...`);
            await new Promise(r => setTimeout(r, tempo));
        }
    }
    dadosAuditoria[idAgente].rodando = false;
    if(!statusGeral[idAgente].includes('❌')) statusGeral[idAgente] = 'CONECTADO';
    logAgente(idAgente, '🏁 Fim do disparo!');
}

io.on('connection', (socket) => {
    EQUIPE.forEach(agente => {
        if (dadosAuditoria[agente.id] && dadosAuditoria[agente.id].logs) dadosAuditoria[agente.id].logs.forEach(l => socket.emit('log', { id: agente.id, msg: l }));
        atualizarDashboard(agente.id);
    });

    socket.on('acao', async (data) => {
        const { comando, id, msgTexto, msgReal } = data; 
        if (comando === 'atualizar_tela') { atualizarDashboard(id); return; }
        if (comando === 'conectar') iniciarCliente(id);
        if (comando === 'parar') dadosAuditoria[id].parou = true;
        
        if (comando === 'disparar') {
            const nomeArquivo = `lista_${id}.txt`;
            if (msgTexto && msgTexto.length > 5) fs.writeFileSync(nomeArquivo, msgTexto); 
            if (fs.existsSync(nomeArquivo)) {
                let txt = fs.readFileSync(nomeArquivo, 'utf8');
                if (txt.charCodeAt(0) === 0xFEFF) txt = txt.slice(1);
                const lista = txt.split('\n').map(l => l.trim()).filter(l => l.length > 5);
                disparar(id, lista, msgReal);
            } else { fs.writeFileSync(nomeArquivo, ""); logAgente(id, '⚠️ Lista vazia!'); }
        }
        if (comando === 'relatorio') {
            const dados = dadosAuditoria[id];
            const nomeArquivo = `Relatorio_${id}.csv`;
            let conteudo = '\uFEFFTELEFONE;STATUS;NOME;RESPOSTA;HORARIO\n';
            const limpa = (n) => n.replace(/\D/g, '').replace(/^55/, '');
            dados.respostas.forEach(r => { conteudo += `${limpa(r.numero)};RESPONDEU ✅;${r.nome};${r.texto};${r.hora}\n`; });
            dados.enviados.forEach(num => { if (!dados.respostas.some(r => r.numero.includes(num))) { conteudo += `${limpa(num)};SEM RESPOSTA ❌;Indefinido;-;-\n`; } });
            try { fs.writeFileSync(nomeArquivo, conteudo, 'utf8'); logAgente(id, 'Relatório salvo!'); } catch(e){}
        }
        if (comando === 'reset') {
            try {
                fs.rmSync(`.wwebjs_auth/session-${id}`, { recursive: true, force: true });
                dadosAuditoria[id] = { enviados: [], respostas: [], falhas: [], logs: [], parou: false, rodando: false };
                salvarBanco(); if (clientes[id]) { clientes[id].destroy(); delete clientes[id]; }
                statusGeral[id] = 'OFFLINE'; logAgente(id, 'Memória resetada.'); atualizarDashboard(id);
            } catch(e){}
        }
    });
});

server.listen(PORTA, () => console.log(`🚀 MARINGÁ V17 RODANDO NA PORTA ${PORTA}`));
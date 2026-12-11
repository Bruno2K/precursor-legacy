(function () {
  'use strict';
  const socket = window.LMTransport.getSocket();
  const expected = ['telefone', 'nome', 'codigocliente', 'banco'];
  function parseRows(data, filename, template) {
    const header = (data[0] || []).map((value) =>
      String(value)
        .replace(/^\uFEFF/, '')
        .trim()
        .toLowerCase(),
    );
    // Accept the previous CSV header as an alias for the current template.
    if (header[2] === 'codigodoador') header[2] = 'codigocliente';
    if (header.length !== 4 || header.some((value, index) => value !== expected[index]))
      throw new Error(
        'Cabeçalho inválido. Use as colunas telefone, nome, codigocliente, banco, nesta ordem.',
      );
    if (filename.length > 50) throw new Error('Renomeie o arquivo para no máximo 50 caracteres.');
    const commandId = Array.from(window.crypto.getRandomValues(new Uint32Array(4)), (value) =>
      value.toString(16).padStart(8, '0'),
    ).join('');
    const rows = [];
    data.slice(1).forEach((values, index) => {
      if (values.every((value) => !String(value).trim())) return;
      const line = index + 2;
      if (values.length !== 4) throw new Error(`Linha ${line}: informe exatamente quatro colunas.`);
      let phone = String(values[0]).replace(/\D/g, '');
      if (phone.length === 10 || phone.length === 11) phone = '55' + phone;
      if (!/^55\d{10,11}$/.test(phone))
        throw new Error(`Linha ${line}: telefone inválido. Informe DDD e número brasileiro.`);
      const [, name, donor, bank] = values.map((value) => String(value).trim());
      if (!name || name.length > 200)
        throw new Error(`Linha ${line}: informe nome com até 200 caracteres.`);
      if (donor.length > 50 || bank.length > 50)
        throw new Error(`Linha ${line}: código do cliente e banco aceitam até 50 caracteres.`);
      rows.push({
        commandId,
        telefone: phone,
        nome: name,
        codigoDoador: donor,
        banco: bank,
        filename,
        quantidade: 0,
        codigo_template: template,
      });
    });
    if (!rows.length || rows.length > 1000)
      throw new Error('O arquivo deve conter de 1 a 1000 contatos.');
    return rows.map((row) => ({ ...row, quantidade: rows.length }));
  }
  window.LMContactImport = { parseRows };
  const file = document.getElementById('csvFile');
  const model = document.getElementById('template_dropdown');
  const status = document.getElementById('sup-import-status');
  const confirm = document.getElementById('sup-import-confirm');
  const choose = document.querySelector('#regCSV a');
  let rows = [],
    busy = false;
  function message(text, error = false) {
    status.textContent = text;
    status.dataset.error = String(error);
  }
  function controls() {
    confirm.disabled = busy || !rows.length || !socket.connected;
    choose.setAttribute('aria-disabled', String(busy || !socket.connected));
    model.disabled = busy;
    confirm.textContent = busy ? 'Importando…' : 'Confirmar importação';
    status.setAttribute('aria-busy', String(busy));
  }
  choose.addEventListener('click', (event) => {
    event.preventDefault();
    if (busy || !socket.connected) return;
    if (!model.value) {
      message('Selecione o modelo de mensagem antes de escolher o arquivo.', true);
      model.focus();
      return;
    }
    file.click();
  });
  model.addEventListener('change', () => {
    rows = [];
    confirm.hidden = true;
    file.value = '';
    message('Modelo alterado. Escolha o arquivo CSV.');
    controls();
  });
  file.addEventListener('change', () => {
    rows = [];
    confirm.hidden = true;
    const selected = file.files[0];
    if (!selected) return;
    if (!/\.csv$/i.test(selected.name)) {
      message('Selecione um arquivo com extensão .csv.', true);
      return;
    }
    if (selected.size > 2 * 1024 * 1024) {
      message('O arquivo deve ter até 2 MB e 1000 contatos.', true);
      return;
    }
    message('Validando arquivo…');
    const selectedModel = model.value;
    window.Papa.parse(selected, {
      skipEmptyLines: 'greedy',
      complete(result) {
        if (model.value !== selectedModel) return;
        try {
          if (result.errors.length)
            throw new Error('Não foi possível ler o CSV. Revise aspas e separadores.');
          rows = parseRows(result.data, selected.name, selectedModel);
          message(
            `${selected.name}: ${rows.length} contatos validados. Modelo: ${model.selectedOptions[0].textContent}. Revise o arquivo antes de confirmar. Contatos já pendentes e telefones repetidos serão ignorados.`,
          );
          confirm.hidden = false;
        } catch (error) {
          message(error.message, true);
        }
        controls();
      },
      error() {
        message('Não foi possível ler o arquivo. Escolha-o novamente.', true);
      },
    });
  });
  confirm.addEventListener('click', () => {
    if (busy || !rows.length || !socket.connected) return;
    busy = true;
    controls();
    message('Importando contatos. Aguarde a confirmação do servidor…');
    socket.timeout(60000).emit('bi-addativo', rows, (error, result) => {
      busy = false;
      if (error)
        message(
          'Resultado ainda não confirmado. Atualize a lista antes de repetir. Contatos pendentes não serão duplicados.',
          true,
        );
      else if (!result?.ok)
        message(
          result?.message ||
            'Não foi possível importar. Nenhum sucesso foi confirmado; revise o arquivo e tente novamente.',
          true,
        );
      else {
        message(
          `Importação confirmada: ${result.inserted} adicionados e ${result.skipped} ignorados por repetição ou por já estarem pendentes.`,
        );
        rows = [];
        file.value = '';
        confirm.hidden = true;
      }
      socket.emit('bi-getmailing');
      controls();
    });
  });
  socket.on('disconnect', () => {
    message('Sem conexão. Aguarde a reconexão para importar.', true);
    controls();
  });
  socket.on('connect', controls);
  controls();
})();

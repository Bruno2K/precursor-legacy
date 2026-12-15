(function () {
  'use strict';
  const socket = window.LMTransport.getSocket();
  socket.lmInlineErrors ||= new Set();
  socket.lmInlineErrors.add('list_template_with_code');
  socket.lmInlineErrors.add('bi-addativo');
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
  const get = (id) => document.getElementById(id);
  const file = get('csvFile');
  const model = get('template_dropdown');
  const modelName = get('sup-import-selected-model');
  const filename = get('sup-import-filename');
  const status = get('sup-import-status');
  const review = get('sup-import-review-heading');
  const confirm = get('sup-import-confirm');
  const resultLink = get('sup-import-result-link');
  const choose = get('regCSV');
  const start = status.textContent.trim().replace(/\s+/g, ' ');
  let selectedFile,
    feedback,
    rows = [];
  let parsing = 0;
  let busy = false;
  let catalogAvailable = model.options.length > 1;
  let finished = false;

  function render() {
    const offline = !socket.connected;
    const text = offline
      ? 'Sem conexão. Aguarde a reconexão para confirmar a importação.'
      : feedback?.text || start;
    if (status.textContent !== text) status.textContent = text;
    status.dataset.error = String(offline || Boolean(feedback?.error));

    const selectedName = model.value ? model.selectedOptions[0].textContent : '';
    modelName.hidden = !selectedName;
    modelName.textContent = selectedName;
    filename.hidden = !selectedFile;
    filename.textContent = selectedFile ? 'Arquivo: ' + selectedFile.name : '';
    choose.textContent = selectedFile && !finished ? 'Trocar CSV' : 'Carregar CSV';
    choose.disabled = busy || !catalogAvailable;
    model.disabled = busy || !catalogAvailable;
    confirm.hidden = !rows.length;
    confirm.disabled = busy || !rows.length || offline;
    confirm.textContent = busy ? 'Importando…' : 'Confirmar importação';
    resultLink.hidden = !finished && !feedback?.checkList;
  }

  function message(text, error = false, checkList = false) {
    feedback = { text, error, checkList };
    render();
  }

  function showValidation(text, error = false) {
    message(text, error);
    if (document.activeElement === choose) review.focus();
  }

  function validateFile() {
    const attempt = ++parsing;
    const selected = selectedFile;
    const template = model.value;
    rows = [];
    finished = false;
    if (!template) {
      message('Selecione o modelo de mensagem para validar o CSV.');
      return;
    }
    if (!selected) {
      message('Escolha o arquivo CSV para validar os contatos.');
      return;
    }
    if (!/\.csv$/i.test(selected.name)) {
      showValidation('Escolha um arquivo com extensão .csv.', true);
      return;
    }
    if (selected.size > 2 * 1024 * 1024) {
      showValidation('O arquivo deve ter até 2 MB. Reduza o CSV e escolha-o novamente.', true);
      return;
    }

    message('Validando arquivo…');
    window.Papa.parse(selected, {
      skipEmptyLines: 'greedy',
      complete(result) {
        if (attempt !== parsing) return;
        try {
          if (result.errors.length)
            throw new Error('Não foi possível ler o CSV. Revise aspas e separadores.');
          rows = parseRows(result.data, selected.name, template);
          const count =
            rows.length === 1 ? '1 contato validado' : rows.length + ' contatos validados';
          showValidation(
            count +
              '. Confira o arquivo e o modelo. Contatos já pendentes e telefones repetidos serão ignorados.',
          );
        } catch (error) {
          showValidation(error.message, true);
        }
      },
      error() {
        if (attempt === parsing)
          showValidation('Não foi possível ler o arquivo. Escolha-o novamente.', true);
      },
    });
  }

  choose.addEventListener('click', () => {
    if (!model.value) {
      message('Selecione o modelo de mensagem antes de escolher o arquivo.', true);
      model.focus();
      return;
    }
    file.value = '';
    file.click();
  });
  model.addEventListener('change', () => {
    if (finished) selectedFile = undefined;
    validateFile();
  });
  file.addEventListener('change', () => {
    if (!file.files[0] || busy) return;
    selectedFile = file.files[0];
    validateFile();
  });
  confirm.addEventListener('click', () => {
    if (busy || !rows.length || !socket.connected) return;
    busy = true;
    review.focus();
    message('Importando contatos. Aguarde a confirmação do servidor…');
    socket.timeout(60000).emit('bi-addativo', rows, (error, result) => {
      busy = false;
      if (error)
        message(
          'Resultado ainda não confirmado. Confira a lista abaixo antes de repetir. Contatos pendentes não serão duplicados.',
          true,
          true,
        );
      else if (!result?.ok)
        message(
          result?.message ||
            'Não foi possível importar. Revise o arquivo ou tente novamente com a mesma seleção.',
          true,
        );
      else {
        messageResult(result);
      }
      if (!finished && !model.value) {
        rows = [];
        render();
      }
      if (!finished && document.activeElement === review && !confirm.disabled) confirm.focus();
      socket.emit('bi-getmailing');
    });
  });

  function messageResult(result) {
    rows = [];
    file.value = '';
    finished = true;
    const inserted = result.inserted === 1 ? 'contato adicionado' : 'contatos adicionados';
    const skipped = result.skipped === 1 ? 'ignorado' : 'ignorados';
    message(
      `Importação confirmada: ${result.inserted} ${inserted} e ${result.skipped} ${skipped} por repetição ou pendência.`,
    );
  }

  socket.on('list_template_with_code', (options) => {
    const previous = model.value;
    const wasAvailable = catalogAvailable;
    catalogAvailable = Boolean(options?.length);
    const placeholder = new Option(
      catalogAvailable ? 'Selecione um modelo de mensagem' : 'Nenhum modelo disponível',
      '',
    );
    placeholder.disabled = true;
    model.options.length = 0;
    model.add(placeholder);
    for (const option of options || [])
      model.add(new Option(option.nome_template, option.codigo_template));
    model.value = [...model.options].some((option) => option.value === previous) ? previous : '';
    if (!catalogAvailable && !busy && !finished) {
      ++parsing;
      rows = [];
      message('Nenhum modelo está disponível para validar o arquivo.');
    } else if (!busy && !finished && ((previous && !model.value) || !wasAvailable)) {
      if (selectedFile) validateFile();
      else {
        feedback = undefined;
        render();
      }
    } else {
      render();
    }
  });
  socket.on('operation_error', ({ event } = {}) => {
    if (event !== 'list_template_with_code') return;
    if (catalogAvailable) {
      modelName.textContent =
        'Não foi possível atualizar os modelos. As opções anteriores estão disponíveis.';
      modelName.hidden = false;
    } else {
      model.options[0].textContent = 'Modelos indisponíveis';
      message('Não foi possível carregar os modelos de mensagem.', true);
    }
  });
  socket.on('disconnect', render);
  socket.on('connect', () => {
    render();
    socket.emit('list_template_with_code', {});
  });
  render();
})();

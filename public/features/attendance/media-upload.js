(function () {
  'use strict';
  function create({
    socket,
    getRecipient,
    uploadUrl,
    fileUrl,
    createId,
    localMode = false,
    onConfirmed = () => {},
  }) {
    const commands = new WeakMap();
    function upload(file, type) {
      if (window.LMRuntime?.messagingProvider === 'baileys' && ['audio', 'ptt'].includes(type)) {
        const mime = String(file?.type || '').split(';')[0];
        if (!['audio/mpeg', 'audio/mp4', 'audio/ogg'].includes(mime)) type = 'document';
        else if (type === 'ptt' && mime !== 'audio/ogg') type = 'audio';
      }
      if (localMode)
        return Promise.reject(
          Object.assign(Error('Upload externo desativado neste ambiente.'), {
            code: 'LOCAL_UPLOAD_DISABLED',
          }),
        );
      if (!file || typeof file !== 'object') return Promise.reject(Error('Arquivo inválido.'));
      if (!socket.connected) return Promise.reject(Error('Sem conexão. Aguarde para enviar.'));
      let entry = commands.get(file);
      if (!entry) {
        const mobile = getRecipient();
        if (!mobile) return Promise.reject(Error('Selecione uma conversa antes de enviar.'));
        entry = { mobile, type, clientMessageId: createId() };
        commands.set(file, entry);
      }
      if (entry.type !== type) return Promise.reject(Error('O tipo do arquivo foi alterado.'));
      if (entry.result) return Promise.resolve(entry.result);
      if (entry.pending) return entry.pending;
      entry.pending = perform(file, entry)
        .then((result) => {
          entry.result = result;
          return result;
        })
        .finally(() => {
          entry.pending = null;
        });
      return entry.pending;
    }
    async function perform(file, entry) {
      const { mobile, type, clientMessageId } = entry;
      const hashfile =
        entry.hashfile ||
        (await new Promise((resolve, reject) => {
          const request = new XMLHttpRequest(),
            body = new FormData();
          const internal = window.LMRuntime?.messagingProvider === 'baileys';
          request.open('POST', internal ? '/api/channel-media' : uploadUrl, true);
          if (internal)
            request.setRequestHeader('Content-Type', file.type || 'application/octet-stream');
          request.timeout = 30000;
          request.onreadystatechange = () => {
            if (request.readyState !== 4) return;
            if (request.status !== 200) return reject(Error('Falha no upload do arquivo.'));
            try {
              const result = JSON.parse(request.responseText);
              if (
                typeof result.hashfile !== 'string' ||
                !/^[a-zA-Z0-9_.-]{1,200}$/.test(result.hashfile) ||
                result.hashfile.includes('..')
              )
                throw Error('Resposta de upload inválida.');
              resolve(result.hashfile);
            } catch (error) {
              reject(error);
            }
          };
          request.onerror = () => reject(Error('Falha de conexão durante o upload.'));
          request.ontimeout = () => reject(Error('Tempo de upload excedido.'));
          body.append('inserirdoc', file);
          request.send(internal ? file : body);
        }));
      entry.hashfile = hashfile;
      const payload = { clientMessageId, mobile, type, hashfile, descfile: file.name };
      const receipt = await new Promise((resolve, reject) =>
        socket.timeout(30000).emit('send_media', payload, (error, result) => {
          if (error)
            return reject(
              Object.assign(Error('Envio não confirmado. Confira a conversa antes de repetir.'), {
                code: 'UNCONFIRMED',
              }),
            );
          if (!result?.ok)
            return reject(
              Object.assign(Error(result?.message || 'Não foi possível registrar a mensagem.'), {
                code: result?.code || 'OPERATION_FAILED',
              }),
            );
          resolve(result);
        }),
      );
      const prefix =
        window.LMRuntime?.messagingProvider === 'baileys' ? '/api/channel-media/' : fileUrl;
      const result = { ...payload, id: receipt.id, state: receipt.state, url: prefix + hashfile };
      // A rendering problem must not turn a committed message into a failed send.
      try {
        await onConfirmed(result);
      } catch {
        window.LMFeedback?.notice('Mensagem registrada. Atualize a conversa para exibi-la.');
      }
      return result;
    }
    return Object.freeze({ upload });
  }
  window.LMMediaUpload = Object.freeze({ create });
})();

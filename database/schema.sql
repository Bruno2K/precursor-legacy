-- Schema-only baseline derived from lmaria.sql; no data or production credentials.
-- MariaDB 11.8. Execute only in a NEW selected database, then apply migrations.
SET FOREIGN_KEY_CHECKS=0;
CREATE TABLE IF NOT EXISTS `tab_api_log` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `dtaccess` timestamp NOT NULL DEFAULT current_timestamp(),
  `dtable` varchar(50) NOT NULL,
  `log` varchar(50) NOT NULL,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

CREATE TABLE IF NOT EXISTS `tab_atendebot` (
  `sessionid` varchar(36) NOT NULL,
  `mobile` bigint(20) NOT NULL,
  `dtin` timestamp NULL DEFAULT current_timestamp(),
  `dtat` timestamp NOT NULL DEFAULT current_timestamp(),
  `name` varchar(100) DEFAULT NULL,
  `account` varchar(10) DEFAULT NULL,
  `photo` varchar(100) DEFAULT NULL,
  `fkto` varchar(36) NOT NULL DEFAULT '551a8fca-f761-11e8-8f2b-000c29f30fe0',
  `fkname` varchar(80) NOT NULL DEFAULT 'Chat Bot',
  `ask` varchar(50) NOT NULL DEFAULT 'WELCOME',
  `transfer` int(11) NOT NULL DEFAULT 0,
  `status` int(11) NOT NULL DEFAULT 0,
  PRIMARY KEY (`sessionid`),
  KEY `idx_mobile` (`mobile`),
  KEY `idx_fkto` (`fkto`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

CREATE TABLE IF NOT EXISTS `tab_atendein` (
  `sessionid` varchar(36) NOT NULL,
  `mobile` bigint(20) NOT NULL,
  `originalMobile` bigint(20) DEFAULT NULL,
  `dtin` timestamp NULL DEFAULT NULL,
  `dtat` timestamp NOT NULL DEFAULT current_timestamp(),
  `name` varchar(100) DEFAULT NULL,
  `account` varchar(10) DEFAULT NULL,
  `photo` varchar(100) DEFAULT NULL,
  `fkto` varchar(36) NOT NULL,
  `fkname` varchar(100) NOT NULL,
  `transfer` int(11) NOT NULL DEFAULT 0,
  `status` int(11) NOT NULL DEFAULT 0,
  `atendir` varchar(50) NOT NULL DEFAULT 'in',
  `sessionBot` varchar(100) DEFAULT '',
  `sessionBotCcs` varchar(100) DEFAULT '',
  `origem` varchar(50) DEFAULT '',
  `optAtendimento` int(11) DEFAULT 0,
  `mailInfo` text DEFAULT '',
  `optValue` varchar(50) DEFAULT '',
  `cnpj` varchar(50) DEFAULT '',
  `codigoDoador` varchar(50) DEFAULT '',
  `protocolo` varchar(250) DEFAULT '',
  `infraMobile` text DEFAULT '',
  PRIMARY KEY (`sessionid`),
  UNIQUE KEY `mobile` (`mobile`),
  KEY `idx_mobile` (`mobile`),
  KEY `idx_fkto` (`fkto`),
  KEY `idx_atendein_dtat` (`dtat`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

CREATE TABLE IF NOT EXISTS `tab_ativo` (
  `id` varchar(50) NOT NULL DEFAULT '',
  `filename` varchar(50) DEFAULT '',
  `nome` varchar(200) DEFAULT NULL,
  `quantidade` int(20) NOT NULL DEFAULT 0,
  `mobile` varchar(20) DEFAULT NULL,
  `banco` varchar(50) DEFAULT NULL,
  `status` int(11) NOT NULL DEFAULT 0,
  `dtcadastro` timestamp NOT NULL DEFAULT current_timestamp(),
  `cpf` varchar(50) NOT NULL,
  `codigoDoador` varchar(50) DEFAULT NULL,
  KEY `idx_ativo_mobile` (`mobile`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb3 COLLATE=utf8mb3_general_ci;

CREATE TABLE IF NOT EXISTS `tab_cadastros` (
  `sessionid` varchar(36) NOT NULL,
  `mobile` bigint(20) NOT NULL,
  `dtcadastro` timestamp NOT NULL DEFAULT current_timestamp(),
  `nome` varchar(100) NOT NULL,
  `account` varchar(10) NOT NULL,
  `photo` varchar(100) NOT NULL,
  `status` int(11) NOT NULL DEFAULT 0,
  PRIMARY KEY (`sessionid`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

CREATE TABLE IF NOT EXISTS `tab_config` (
  `id` bigint(20) DEFAULT 1,
  `robotsikmedia` int(11) DEFAULT 0,
  `rtserver` varchar(50) DEFAULT NULL,
  `nats` int(11) DEFAULT 0,
  `waendpoint` char(3) DEFAULT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

CREATE TABLE IF NOT EXISTS `tab_data_fechado` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `data` date NOT NULL,
  `fk_msg` bigint(20) NOT NULL,
  `status` int(11) DEFAULT 1,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_data_fechado_data` (`data`),
  KEY `idx_fk_msg` (`fk_msg`),
  CONSTRAINT `fk_data_fechado_msg` FOREIGN KEY (`fk_msg`) REFERENCES `tab_msg_fechado` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_uca1400_ai_ci;

CREATE TABLE IF NOT EXISTS `tab_encerrain` (
  `sessionid` varchar(36) NOT NULL,
  `mobile` bigint(20) NOT NULL,
  `dtin` timestamp NULL DEFAULT NULL,
  `dtat` timestamp NULL DEFAULT NULL,
  `dten` timestamp NOT NULL DEFAULT current_timestamp(),
  `name` varchar(80) DEFAULT NULL,
  `account` varchar(10) DEFAULT NULL,
  `photo` varchar(100) DEFAULT NULL,
  `fkto` varchar(36) NOT NULL,
  `fkname` varchar(80) NOT NULL,
  `transfer` int(11) NOT NULL,
  `status` int(11) NOT NULL DEFAULT 0,
  `cnpj` varchar(15) DEFAULT '',
  `codigoDoador` varchar(250) DEFAULT NULL,
  `segmento` varchar(50) DEFAULT NULL,
  `atendir` varchar(50) NOT NULL DEFAULT 'in',
  `pedido` varchar(15) DEFAULT NULL,
  `valor` varchar(10) DEFAULT NULL,
  `reports` int(11) DEFAULT 0,
  `sessionBot` varchar(100) DEFAULT NULL,
  `origem` varchar(50) DEFAULT '',
  `sessionBotCcs` varchar(50) DEFAULT '',
  `optAtendimento` int(11) DEFAULT NULL,
  `optValue` varchar(50) DEFAULT NULL,
  `banco` varchar(250) DEFAULT NULL,
  `protocolo` varchar(250) DEFAULT NULL,
  PRIMARY KEY (`sessionid`),
  KEY `idx_encerrain_dten` (`dten`),
  KEY `idx_encerrain_mobile` (`mobile`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

CREATE TABLE IF NOT EXISTS `tab_filain` (
  `mobile` bigint(20) NOT NULL,
  `dtin` timestamp NOT NULL DEFAULT current_timestamp(),
  `account` varchar(10) DEFAULT NULL,
  `photo` varchar(100) DEFAULT NULL,
  `name` varchar(100) DEFAULT NULL,
  `status` int(11) NOT NULL DEFAULT 1,
  `sessionBot` varchar(100) NOT NULL DEFAULT '1',
  `intent` varchar(100) NOT NULL DEFAULT '1',
  `optAtendimento` int(11) NOT NULL DEFAULT 1,
  `origem` varchar(50) NOT NULL DEFAULT '1',
  `sessionBotCcs` varchar(50) NOT NULL DEFAULT '1',
  `optValue` varchar(50) NOT NULL DEFAULT '1',
  `error_count` int(11) NOT NULL DEFAULT 1,
  `protocolo` varchar(250) NOT NULL DEFAULT '1',
  PRIMARY KEY (`mobile`),
  KEY `idx_filain_dtin` (`dtin`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

CREATE TABLE IF NOT EXISTS `tab_gestao_usuarios` (
  `id` varchar(36) NOT NULL DEFAULT uuid(),
  `supervisor` varchar(100) NOT NULL,
  `supervisorId` varchar(36) NOT NULL,
  `operador` varchar(100) NOT NULL,
  `operadorId` varchar(36) DEFAULT NULL,
  `acao` varchar(50) NOT NULL,
  `data` timestamp NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

CREATE TABLE IF NOT EXISTS `tab_logins` (
  `id` varchar(100) NOT NULL,
  `fkid` mediumtext DEFAULT NULL,
  `fkname` mediumtext DEFAULT NULL,
  `date` timestamp NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  `status` mediumtext DEFAULT NULL,
  PRIMARY KEY (`id`) USING BTREE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

CREATE TABLE IF NOT EXISTS `tab_logs` (
  `id` varchar(36) NOT NULL,
  `sessionid` varchar(36) NOT NULL,
  `uid` varchar(20) NOT NULL DEFAULT '',
  `dt` timestamp NOT NULL DEFAULT current_timestamp(),
  `serialized` text DEFAULT '',
  `ack` int(11) NOT NULL DEFAULT 0,
  `fromid` varchar(36) DEFAULT NULL,
  `fromname` varchar(100) DEFAULT NULL,
  `toid` varchar(36) DEFAULT NULL,
  `toname` varchar(100) DEFAULT NULL,
  `msgdir` char(1) DEFAULT NULL,
  `msgtype` varchar(10) DEFAULT NULL,
  `msgtext` text DEFAULT NULL,
  `msgurl` text DEFAULT NULL,
  `msgcaption` text DEFAULT NULL,
  `status` int(11) NOT NULL DEFAULT 0,
  `infraMobile` text NOT NULL DEFAULT '0',
  `stread` int(11) NOT NULL DEFAULT 0,
  PRIMARY KEY (`id`) USING BTREE,
  KEY `idx_sessionid` (`sessionid`) USING BTREE,
  KEY `infraMobile` (`infraMobile`(768)) USING BTREE,
  KEY `serialized` (`serialized`(768)) USING BTREE,
  KEY `idx_logs_dt_sessionid` (`dt`,`sessionid`) USING BTREE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

CREATE TABLE IF NOT EXISTS `tab_msg_fechado` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `nome` varchar(100) NOT NULL,
  `texto` text NOT NULL,
  `status` int(11) DEFAULT 1,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_uca1400_ai_ci;

CREATE TABLE IF NOT EXISTS `tab_outbound` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `mobile` varchar(20) NOT NULL DEFAULT '0',
  `msg` varchar(500) NOT NULL DEFAULT '0',
  `status` int(11) NOT NULL DEFAULT 0,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 COLLATE=latin1_swedish_ci;

CREATE TABLE IF NOT EXISTS `tab_pedidos` (
  `id` varchar(36) NOT NULL,
  `sessionid` varchar(36) NOT NULL,
  `dtpedido` timestamp NULL DEFAULT current_timestamp(),
  `segmento` varchar(50) DEFAULT NULL,
  `pedido` varchar(15) DEFAULT NULL,
  `valor` varchar(10) DEFAULT NULL,
  `status` int(11) NOT NULL DEFAULT 0,
  PRIMARY KEY (`id`),
  KEY `idx_sessionid` (`sessionid`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 COLLATE=latin1_swedish_ci;

CREATE TABLE IF NOT EXISTS `tab_prior` (
  `mobile` bigint(20) NOT NULL,
  PRIMARY KEY (`mobile`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

CREATE TABLE IF NOT EXISTS `tab_profiles` (
  `mobile` bigint(20) NOT NULL,
  `dt` timestamp NOT NULL DEFAULT current_timestamp(),
  `name` varchar(100) NOT NULL,
  `account` varchar(10) NOT NULL,
  `photo` varchar(100) NOT NULL,
  `status` int(11) NOT NULL DEFAULT 1,
  PRIMARY KEY (`mobile`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

CREATE TABLE IF NOT EXISTS `tab_questions` (
  `id` varchar(50) NOT NULL DEFAULT uuid(),
  `message` text NOT NULL,
  `dataCadastro` timestamp NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

CREATE TABLE IF NOT EXISTS `tab_rtpybox` (
  `id` varchar(36) NOT NULL,
  `dtin` timestamp NOT NULL DEFAULT current_timestamp(),
  `event` text DEFAULT NULL,
  `mobile` text DEFAULT NULL,
  `contact_mobile` text DEFAULT NULL,
  `contact_name` text DEFAULT NULL,
  `contact_type` text DEFAULT NULL,
  `message_id` text DEFAULT NULL,
  `message_dt` text DEFAULT NULL,
  `message_dir` text DEFAULT NULL,
  `message_type` text DEFAULT NULL,
  `body_text` text DEFAULT NULL,
  `body_caption` text DEFAULT NULL,
  `body_mimetype` text DEFAULT NULL,
  `body_size` text DEFAULT NULL,
  `body_url` text DEFAULT NULL,
  `ack` int(11) NOT NULL DEFAULT 2,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

CREATE TABLE IF NOT EXISTS `tab_sikmedia` (
  `id` varchar(36) NOT NULL,
  `dt` timestamp NOT NULL DEFAULT current_timestamp(),
  `toid` varchar(36) DEFAULT NULL,
  `typefile` varchar(10) DEFAULT NULL,
  `hashfile` varchar(100) DEFAULT NULL,
  `descfile` varchar(500) DEFAULT NULL,
  `status` int(11) DEFAULT 0,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

CREATE TABLE IF NOT EXISTS `tab_statusen` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `descricao` varchar(100) DEFAULT NULL,
  `pedido` int(11) DEFAULT 0,
  `status` int(11) DEFAULT 1,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

CREATE TABLE IF NOT EXISTS `tab_templates` (
  `id` varchar(250) NOT NULL,
  `nome_template` varchar(250) NOT NULL,
  `codigo_template` varchar(250) DEFAULT NULL,
  `texto_template` text NOT NULL,
  `image_template` varchar(500) DEFAULT NULL,
  UNIQUE KEY `codigo_template` (`codigo_template`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

CREATE TABLE IF NOT EXISTS `tab_timeout` (
  `id` varchar(50) NOT NULL,
  `fkid_atendente` mediumtext NOT NULL,
  `nome_atendente` mediumtext NOT NULL,
  `fkid_supervisor` mediumtext DEFAULT NULL,
  `nome_supervisor` mediumtext DEFAULT NULL,
  `motivo_desbloqueio` mediumtext DEFAULT NULL,
  `data_bloqueio` timestamp NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  `data_desbloqueio` timestamp NULL DEFAULT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci ROW_FORMAT=DYNAMIC;

CREATE TABLE IF NOT EXISTS `tab_timeoutlogs` (
  `sessionid` text DEFAULT NULL,
  `mobile` text DEFAULT NULL,
  `dtin` text DEFAULT NULL,
  `dtout` text DEFAULT NULL,
  `intent` text DEFAULT NULL,
  `optAtendimento` text DEFAULT NULL,
  `error_count` text DEFAULT NULL,
  `wpp` text DEFAULT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

CREATE TABLE IF NOT EXISTS `tab_transferin` (
  `mobile` bigint(20) NOT NULL,
  `dtin` timestamp NOT NULL DEFAULT current_timestamp(),
  `transferid` varchar(36) NOT NULL,
  `transfername` varchar(80) NOT NULL,
  `transfertry` int(11) DEFAULT 1,
  PRIMARY KEY (`mobile`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

CREATE TABLE IF NOT EXISTS `tab_treinamento` (
  `training` text DEFAULT NULL,
  `id` text DEFAULT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

CREATE TABLE IF NOT EXISTS `tab_usuarios` (
  `id` varchar(36) NOT NULL,
  `dtcadastro` timestamp NOT NULL DEFAULT current_timestamp(),
  `perfil` int(11) DEFAULT 3,
  `photo` varchar(100) DEFAULT NULL,
  `nome` varchar(100) NOT NULL,
  `usuario` varchar(30) NOT NULL,
  `senha` varchar(50) NOT NULL,
  `status` int(11) NOT NULL DEFAULT 1,
  `bloqueado` text NOT NULL DEFAULT '1',
  `tema` varchar(50) NOT NULL DEFAULT '1',
  `avatar` varchar(50) NOT NULL DEFAULT 'AVT-1',
  `userLock` int(11) NOT NULL DEFAULT 1,
  PRIMARY KEY (`id`),
  KEY `idx_usuarios_id` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci COMMENT='perfil: \r\n\r\n1 - Gerente \r\n2 - Supervisor\r\n3 - Atendente\r\n\r\n';

CREATE TABLE IF NOT EXISTS `tab_waboxappin` (
  `id` varchar(36) NOT NULL,
  `serialized` text DEFAULT '',
  `host` varchar(30) NOT NULL,
  `uid` text DEFAULT NULL,
  `dtin` timestamp NOT NULL DEFAULT current_timestamp(),
  `contact_uid` text DEFAULT NULL,
  `contact_name` text DEFAULT NULL,
  `contact_type` text DEFAULT NULL,
  `message_dtm` text DEFAULT NULL,
  `message_uid` text DEFAULT NULL,
  `message_cuid` text DEFAULT NULL,
  `message_dir` text DEFAULT NULL,
  `message_type` text DEFAULT NULL,
  `message_ack` text DEFAULT NULL,
  `body_caption` text DEFAULT NULL,
  `body_contact` text DEFAULT NULL,
  `body_duration` text DEFAULT NULL,
  `body_lat` text DEFAULT NULL,
  `body_lng` text DEFAULT NULL,
  `body_mimetype` text DEFAULT NULL,
  `body_name` text DEFAULT NULL,
  `body_size` text DEFAULT NULL,
  `body_text` text DEFAULT NULL,
  `body_thumb` text DEFAULT NULL,
  `body_url` text DEFAULT NULL,
  `body_vcard` text DEFAULT NULL,
  `status` int(11) DEFAULT NULL,
  PRIMARY KEY (`id`) USING BTREE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
SET FOREIGN_KEY_CHECKS=1;

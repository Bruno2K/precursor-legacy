-- Additive, restartable backfill of the five legacy slots. Legacy source is retained.
CREATE TABLE IF NOT EXISTS app_quick_replies (
 user_id VARCHAR(36) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci NOT NULL,
 position INT UNSIGNED NOT NULL,
 message TEXT NOT NULL,
 updated_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
 PRIMARY KEY (user_id,position),
 CONSTRAINT fk_quick_reply_user FOREIGN KEY (user_id) REFERENCES tab_usuarios(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
INSERT INTO app_quick_replies (user_id,position,message)
SELECT u.id,slots.position,q.message FROM tab_usuarios u
CROSS JOIN (SELECT 1 AS position UNION ALL SELECT 2 UNION ALL SELECT 3 UNION ALL SELECT 4 UNION ALL SELECT 5) slots
JOIN tab_questions q ON q.id=CONCAT('questioInput',slots.position,'_',u.id)
WHERE 1=1
ON DUPLICATE KEY UPDATE user_id=VALUES(user_id);

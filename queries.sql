SELECT id, name FROM profiles ORDER BY rowid;

SELECT m.id, m.full_name, p.name AS profile, COUNT(c.id) AS clients
FROM managers m JOIN profiles p ON p.id = m.profile_id
LEFT JOIN clients c ON c.manager_id = m.id
GROUP BY m.id ORDER BY m.rowid;

SELECT c.id, c.legal_form, c.name, p.name AS profile, c.manager_id, m.full_name
FROM clients c JOIN managers m ON c.manager_id = m.id
JOIN profiles p ON c.profile_id = p.id
ORDER BY c.rowid;

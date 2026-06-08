const sql = require('mssql');

const config = {
    server: 'localhost',  
    database: 'DIPLOM',
    user: 'node_user',    
    password: 'StrongP@ssw0rd2026',    
    options: {
        encrypt: false,
        trustServerCertificate: true
    }
};

async function executeQuery(query) {
    try {
        let pool = await sql.connect(config);
        let result = await pool.request().query(query);
        return result.recordset;
    } catch (err) {
        console.error('Ошибка БД:', err);
        throw err;
    }
}

module.exports = { executeQuery, sql };
const express = require('express');
const session = require('express-session');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const bcrypt = require('bcrypt');
const { executeQuery } = require('./config/db');

const app = express();
const port = 3000;
const saltRounds = 10;

app.set('view engine', 'ejs');
app.use(express.static('public'));
app.use(express.urlencoded({ extended: true }));
app.use(express.json());

const storage = multer.diskStorage({
    destination: function (req, file, cb) {
        const uploadDir = 'public/uploads/avatars';
        if (!fs.existsSync(uploadDir)) {
            fs.mkdirSync(uploadDir, { recursive: true });
        }
        cb(null, uploadDir);
    },
    filename: function (req, file, cb) {
        const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1E9);
        const ext = path.extname(file.originalname);
        cb(null, 'avatar-' + uniqueSuffix + ext);
    }
});

const fileFilter = (req, file, cb) => {
    if (file.mimetype.startsWith('image/')) {
        cb(null, true);
    } else {
        cb(new Error('Можно загружать только изображения'), false);
    }
};

const upload = multer({
    storage: storage,
    fileFilter: fileFilter,
    limits: { fileSize: 5 * 1024 * 1024 }
});

app.use(session({
    secret: 'diplom-secret-key',
    resave: false,
    saveUninitialized: false,
    cookie: { maxAge: 1000 * 60 * 60 * 24 }
}));

const requireAuth = (req, res, next) => {
    if (!req.session.user) return res.redirect('/login');
    next();
};

const requireAdmin = (req, res, next) => {
    if (!req.session.user || req.session.user.роль !== 'Администратор') {
        return res.status(403).send('Доступ запрещен');
    }
    next();
};

async function hasOverdueItems(сотрудникId) {
    const result = await executeQuery(`
        SELECT COUNT(*) as count
        FROM Движения
        WHERE сотрудникId = ${сотрудникId}
          AND датаВозврата IS NULL
          AND плановаяДатаВозврата < GETDATE()
    `);
    return result[0].count > 0;
}

app.use(async (req, res, next) => {
    res.locals.user = req.session.user;

    if (req.session.user) {
        try {
            const settings = await executeQuery(`
                SELECT цвет_темы, размер_шрифта
                FROM НастройкиПользователя 
                WHERE пользовательId = ${req.session.user.id}
            `);
            if (settings.length > 0) {
                res.locals.userTheme = settings[0].цвет_темы || 'orange';
                res.locals.userFont = settings[0].размер_шрифта || 'medium';
            } else {
                res.locals.userTheme = 'orange';
                res.locals.userFont = 'medium';
            }
        } catch (err) {
            res.locals.userTheme = 'orange';
            res.locals.userFont = 'medium';
        }
    }

    next();
});

app.get('/register', (req, res) => {
    res.render('register', { error: null, success: null });
});

app.post('/register', async (req, res) => {
    const { фио, отдел, табельныйНомер, должность, телефон, email, логин, пароль } = req.body;

    try {
        const existingUser = await executeQuery(`SELECT * FROM Пользователи WHERE логин = '${логин}'`);
        if (existingUser.length > 0) {
            return res.render('register', { error: 'Пользователь с таким логином уже существует', success: null });
        }

        const existingTabNumber = await executeQuery(`SELECT * FROM Сотрудники WHERE табельныйНомер = '${табельныйНомер}'`);
        if (existingTabNumber.length > 0) {
            return res.render('register', { error: 'Сотрудник с таким табельным номером уже существует', success: null });
        }

        const hashedPassword = await bcrypt.hash(пароль, saltRounds);

        const newEmployee = await executeQuery(`
            INSERT INTO Сотрудники (фио, отдел, табельныйНомер, должность, телефон, email, активен)
            OUTPUT INSERTED.id
            VALUES ('${фио}', '${отдел}', '${табельныйНомер}', '${должность || ''}', '${телефон || ''}', '${email}', 1)
        `);

        const сотрудникId = newEmployee[0].id;

        await executeQuery(`
            INSERT INTO Пользователи (сотрудникId, логин, пароль, роль, email)
            VALUES (${сотрудникId}, '${логин}', '${hashedPassword}', 'Сотрудник', '${email}')
        `);

        res.render('register', { error: null, success: '✅ Регистрация успешна! Сейчас вы будете перенаправлены на страницу входа...' });
    } catch (err) {
        console.error(err);
        res.render('register', { error: 'Ошибка при регистрации: ' + err.message, success: null });
    }
});

app.get('/login', (req, res) => {
    if (req.session.user) return res.redirect('/');
    res.render('login', { error: null });
});

app.post('/login', async (req, res) => {
    const { логин, пароль } = req.body;

    try {
        await executeQuery(`
            UPDATE Движения 
            SET статус = 'Просрочено'
            WHERE датаВозврата IS NULL AND плановаяДатаВозврата < GETDATE() AND статус != 'Просрочено'
        `);

        const users = await executeQuery(`
            SELECT п.*, с.фио, с.отдел, с.должность, с.фото_url as сотрудник_фото
            FROM Пользователи п
            LEFT JOIN Сотрудники с ON п.сотрудникId = с.id
            WHERE п.логин = '${логин}'
        `);

        if (users.length === 0) return res.render('login', { error: 'Неверный логин или пароль' });

        const user = users[0];

        const isPasswordValid = await bcrypt.compare(пароль, user.пароль);

        if (!isPasswordValid) return res.render('login', { error: 'Неверный логин или пароль' });

        req.session.user = {
            id: user.id,
            логин: user.логин,
            сотрудникId: user.сотрудникId,
            фио: user.фио || user.логин,
            роль: user.роль,
            аватар_url: user.роль === 'Администратор' ? user.аватар_url : user.сотрудник_фото
        };

        await executeQuery(`UPDATE Пользователи SET последний_вход = GETDATE() WHERE id = ${user.id}`);
        res.redirect('/');
    } catch (err) {
        console.error(err);
        res.render('login', { error: 'Ошибка сервера' });
    }
});

app.get('/logout', (req, res) => {
    req.session.destroy(() => res.redirect('/login'));
});

app.get('/', requireAuth, async (req, res) => {
    try {
        await executeQuery(`
            UPDATE Движения 
            SET статус = 'Просрочено'
            WHERE датаВозврата IS NULL AND плановаяДатаВозврата < GETDATE() AND статус != 'Просрочено'
        `);

        let query;

        if (req.session.user.роль === 'Администратор') {
            query = `
                SELECT 
                    д.id as ДвижениеId,
                    с.id as СотрудникId,
                    с.фио AS Сотрудник,
                    п.наименование AS Предмет,
                    д.датаВыдачи,
                    д.плановаяДатаВозврата,
                    д.статус
                FROM Движения д
                JOIN Сотрудники с ON д.сотрудникId = с.id
                JOIN Предметы п ON д.предметId = п.id
                WHERE д.датаВозврата IS NULL
                ORDER BY д.плановаяДатаВозврата
            `;
        } else {
            query = `
                SELECT 
                    д.id as ДвижениеId,
                    с.фио AS Сотрудник,
                    п.наименование AS Предмет,
                    д.датаВыдачи,
                    д.плановаяДатаВозврата,
                    д.статус
                FROM Движения д
                JOIN Сотрудники с ON д.сотрудникId = с.id
                JOIN Предметы п ON д.предметId = п.id
                WHERE д.датаВозврата IS NULL 
                  AND д.сотрудникId = ${req.session.user.сотрудникId}
                ORDER BY д.плановаяДатаВозврата
            `;
        }

        const items = await executeQuery(query);
        res.render('index', { items });
    } catch (err) {
        res.send('Ошибка: ' + err.message);
    }
});

app.get('/items', requireAuth, async (req, res) => {
    try {
        const query = `
            SELECT 
                п.id,
                п.наименование,
                тп.название AS тип,
                п.инвентарныйНомер,
                сп.название AS статус,
                п.статусId
            FROM Предметы п
            JOIN ТипыПредметов тп ON п.типId = тп.id
            JOIN СтатусыПредметов сп ON п.статусId = сп.id
            ORDER BY п.наименование
        `;
        const items = await executeQuery(query);
        res.render('items', { items });
    } catch (err) {
        res.send('Ошибка: ' + err.message);
    }
});

app.get('/booking', requireAuth, async (req, res) => {
    if (req.session.user.роль === 'Администратор') {
        return res.redirect('/');
    }

    try {
        const itemsQuery = `
            SELECT 
                п.id,
                п.наименование,
                п.инвентарныйНомер,
                сп.название AS статус,
                п.макс_срок_дней
            FROM Предметы п
            JOIN СтатусыПредметов сп ON п.статусId = сп.id
            WHERE сп.название = 'В наличии'
            ORDER BY п.наименование
        `;
        const items = await executeQuery(itemsQuery);
        res.render('booking', { items, error: null, success: null });
    } catch (err) {
        res.send('Ошибка: ' + err.message);
    }
});

app.post('/booking', requireAuth, async (req, res) => {
    if (req.session.user.роль === 'Администратор') {
        return res.redirect('/');
    }

    const { предметId, датаВозврата } = req.body;
    const сотрудникId = req.session.user.сотрудникId;

    try {
        const itemCheck = await executeQuery(`
            SELECT п.*, сп.название as статус_название
            FROM Предметы п
            JOIN СтатусыПредметов сп ON п.статусId = сп.id
            WHERE п.id = ${предметId}
        `);

        if (itemCheck.length === 0) {
            const items = await executeQuery(`
                SELECT п.id, п.наименование, п.инвентарныйНомер, сп.название AS статус, п.макс_срок_дней
                FROM Предметы п
                JOIN СтатусыПредметов сп ON п.статусId = сп.id
                WHERE сп.название = 'В наличии'
                ORDER BY п.наименование
            `);
            return res.render('booking', { items, error: 'Предмет не найден', success: null });
        }

        const item = itemCheck[0];

        if (item.статус_название !== 'В наличии') {
            const items = await executeQuery(`
                SELECT п.id, п.наименование, п.инвентарныйНомер, сп.название AS статус, п.макс_срок_дней
                FROM Предметы п
                JOIN СтатусыПредметов сп ON п.статусId = сп.id
                WHERE сп.название = 'В наличии'
                ORDER BY п.наименование
            `);
            return res.render('booking', { items, error: 'Этот предмет сейчас недоступен для бронирования', success: null });
        }

        let plannedReturnDate;
        if (датаВозврата) {
            plannedReturnDate = датаВозврата;
        } else {
            const today = new Date();
            today.setDate(today.getDate() + (item.макс_срок_дней || 14));
            const year = today.getFullYear();
            const month = String(today.getMonth() + 1).padStart(2, '0');
            const day = String(today.getDate()).padStart(2, '0');
            plannedReturnDate = `${year}-${month}-${day}`;
        }

        await executeQuery(`
            INSERT INTO Движения (сотрудникId, предметId, датаВыдачи, плановаяДатаВозврата, статус)
            VALUES (${сотрудникId}, ${предметId}, GETDATE(), '${plannedReturnDate}', 'Забронировано')
        `);

        await executeQuery(`
            UPDATE Предметы 
            SET статусId = (SELECT id FROM СтатусыПредметов WHERE название = 'Забронирован')
            WHERE id = ${предметId}
        `);

        const items = await executeQuery(`
            SELECT п.id, п.наименование, п.инвентарныйНомер, сп.название AS статус, п.макс_срок_дней
            FROM Предметы п
            JOIN СтатусыПредметов сп ON п.статусId = сп.id
            WHERE сп.название = 'В наличии'
            ORDER BY п.наименование
        `);
        res.render('booking', { items, error: null, success: '✅ Предмет успешно забронирован! Администратор выдаст его вам после подтверждения.' });
    } catch (err) {
        console.error(err);
        const items = await executeQuery(`
            SELECT п.id, п.наименование, п.инвентарныйНомер, сп.название AS статус, п.макс_срок_дней
            FROM Предметы п
            JOIN СтатусыПредметов сп ON п.статусId = сп.id
            WHERE сп.название = 'В наличии'
            ORDER BY п.наименование
        `);
        res.render('booking', { items, error: 'Ошибка при бронировании: ' + err.message, success: null });
    }
});

app.post('/issue-item', requireAuth, requireAdmin, async (req, res) => {
    const { движениеId } = req.body;

    try {
        
        const movementQuery = `
            SELECT 
                д.сотрудникId,
                д.предметId,
                п.наименование as предмет_название
            FROM Движения д
            JOIN Предметы п ON д.предметId = п.id
            WHERE д.id = ${движениеId} AND д.статус = 'Забронировано'
        `;
        
        const movements = await executeQuery(movementQuery);
        if (movements.length === 0) {
            return res.status(404).json({ error: 'Бронь не найдена или уже выдана' });
        }

        const movement = movements[0];

        
        const просрочкиCheck = await executeQuery(`
            SELECT COUNT(*) as cnt
            FROM Движения 
            WHERE сотрудникId = ${movement.сотрудникId}
              AND датаВозврата IS NULL
              AND плановаяДатаВозврата < GETDATE()
        `);
        
        const hasOverdue = просрочкиCheck[0].cnt > 0;
        
        if (hasOverdue) {
            return res.status(400).json({ 
                error: 'Невозможно выдать предмет - у сотрудника есть невозвращённые предметы.' 
            });
        }

        
        await executeQuery(`
            UPDATE Движения 
            SET статус = 'Выдано'
            WHERE id = ${движениеId}
        `);

        await executeQuery(`
            UPDATE Предметы 
            SET статусId = (SELECT id FROM СтатусыПредметов WHERE название = 'Выдан')
            WHERE id = ${movement.предметId}
        `);

        res.json({ success: true, message: 'Предмет успешно выдан сотруднику' });
    } catch (err) {
        console.error('Ошибка при выдаче:', err);
        res.status(500).json({ error: err.message });
    }
});

app.post('/return-item', requireAuth, async (req, res) => {
    const { движениеId } = req.body;

    try {
        const movementQuery = `
            SELECT д.*, п.наименование as предмет_название
            FROM Движения д
            JOIN Предметы п ON д.предметId = п.id
            WHERE д.id = ${движениеId}
        `;

        const movements = await executeQuery(movementQuery);
        if (movements.length === 0) {
            return res.status(404).json({ error: 'Запись не найдена' });
        }

        const movement = movements[0];

        await executeQuery(`
            UPDATE Движения 
            SET датаВозврата = GETDATE(), статус = 'Возвращено'
            WHERE id = ${движениеId}
        `);

        await executeQuery(`
            UPDATE Предметы 
            SET статусId = (SELECT id FROM СтатусыПредметов WHERE название = 'В наличии')
            WHERE id = ${movement.предметId}
        `);

        res.json({ success: true, message: 'Предмет успешно возвращен' });
    } catch (err) {
        console.error('Ошибка при возврате:', err);
        res.status(500).json({ error: err.message });
    }
});

app.get('/employees', requireAuth, requireAdmin, async (req, res) => {
    try {
        const query = `
            SELECT 
                с.id,
                с.фио,
                с.отдел,
                с.должность,
                с.табельныйНомер,
                с.телефон,
                с.email,
                с.фото_url,
                п.логин,
                п.роль,
                COALESCE((SELECT COUNT(*) FROM Движения д WHERE д.сотрудникId = с.id), 0) AS всего_брали,
                COALESCE((SELECT COUNT(*) FROM Движения д WHERE д.сотрудникId = с.id AND д.датаВозврата IS NULL), 0) AS вещей_на_руках
            FROM Сотрудники с
            LEFT JOIN Пользователи п ON с.id = п.сотрудникId
            WHERE с.активен = 1
            ORDER BY с.фио
        `;
        const employees = await executeQuery(query);
        res.render('employees', { employees });
    } catch (err) {
        res.send('Ошибка: ' + err.message);
    }
});

app.get('/employee/:id', requireAuth, requireAdmin, async (req, res) => {
    try {
        const employeeId = req.params.id;

        const employeeQuery = `
            SELECT с.*, п.логин, п.роль
            FROM Сотрудники с
            LEFT JOIN Пользователи п ON с.id = п.сотрудникId
            WHERE с.id = ${employeeId}
        `;

        const itemsQuery = `
            SELECT 
                п.наименование AS Предмет,
                д.датаВыдачи,
                д.плановаяДатаВозврата,
                д.датаВозврата,
                д.статус
            FROM Движения д
            JOIN Предметы п ON д.предметId = п.id
            WHERE д.сотрудникId = ${employeeId}
            ORDER BY д.датаВыдачи DESC
        `;

        const statsQuery = `
            SELECT 
                COUNT(*) as всего,
                SUM(CASE WHEN датаВозврата IS NULL THEN 1 ELSE 0 END) as на_руках,
                SUM(CASE WHEN статус = 'Просрочено' THEN 1 ELSE 0 END) as просрочено
            FROM Движения 
            WHERE сотрудникId = ${employeeId}
        `;

        const [employee] = await executeQuery(employeeQuery);
        const items = await executeQuery(itemsQuery);
        const statsResult = await executeQuery(statsQuery);
        const stats = statsResult[0] || { всего: 0, на_руках: 0, просрочено: 0 };

        res.render('employee-detail', { employee, items, stats });
    } catch (err) {
        res.send('Ошибка: ' + err.message);
    }
});

app.get('/profile', requireAuth, async (req, res) => {
    try {
        if (req.session.user.роль === 'Администратор') {
            const adminQuery = `SELECT id, логин, роль, аватар_url FROM Пользователи WHERE id = ${req.session.user.id}`;
            const adminData = await executeQuery(adminQuery);
            if (adminData.length > 0) req.session.user.аватар_url = adminData[0].аватар_url;

            const statsQuery = `
                SELECT 
                    (SELECT COUNT(*) FROM Сотрудники WHERE активен = 1) as всего_сотрудников,
                    (SELECT COUNT(*) FROM Предметы WHERE статусId = 1) as всего_предметов,
                    (SELECT COUNT(*) FROM Движения WHERE датаВозврата IS NULL) as активных_выдач
            `;
            const statsResult = await executeQuery(statsQuery);
            const stats = statsResult[0] || { всего_сотрудников: 0, всего_предметов: 0, активных_выдач: 0 };
            return res.render('profile', { user: req.session.user, stats, employee: null, items: null });
        }

        const сотрудникId = req.session.user.сотрудникId;
        const employeeQuery = `SELECT * FROM Сотрудники WHERE id = ${сотрудникId}`;
        const employees = await executeQuery(employeeQuery);
        if (employees.length === 0) return res.status(404).send('Сотрудник не найден');
        const employee = employees[0];

        const statsQuery = `
            SELECT 
                COUNT(*) as всего,
                SUM(CASE WHEN датаВозврата IS NULL THEN 1 ELSE 0 END) as на_руках,
                SUM(CASE WHEN статус = 'Просрочено' THEN 1 ELSE 0 END) as просрочено
            FROM Движения WHERE сотрудникId = ${сотрудникId}
        `;
        const statsResult = await executeQuery(statsQuery);
        const stats = statsResult[0] || { всего: 0, на_руках: 0, просрочено: 0 };

        const itemsQuery = `
            SELECT 
                п.наименование AS Предмет,
                д.датаВыдачи,
                д.плановаяДатаВозврата,
                д.датаВозврата,
                д.статус
            FROM Движения д
            JOIN Предметы п ON д.предметId = п.id
            WHERE д.сотрудникId = ${сотрудникId}
            ORDER BY д.датаВыдачи DESC
        `;
        const items = await executeQuery(itemsQuery);
        res.render('profile', { user: req.session.user, employee, stats, items });
    } catch (err) {
        console.error(err);
        res.status(500).send('Ошибка сервера: ' + err.message);
    }
});

app.post('/upload-avatar', requireAuth, upload.single('avatar'), async (req, res) => {
    try {
        if (!req.file) return res.redirect('/profile?error=Файл не выбран');
        const avatarUrl = '/uploads/avatars/' + req.file.filename;
        if (req.session.user.роль === 'Администратор') {
            await executeQuery(`UPDATE Пользователи SET аватар_url = '${avatarUrl}' WHERE id = ${req.session.user.id}`);
            req.session.user.аватар_url = avatarUrl;
        } else {
            await executeQuery(`UPDATE Сотрудники SET фото_url = '${avatarUrl}' WHERE id = ${req.session.user.сотрудникId}`);
            req.session.user.аватар_url = avatarUrl;
        }
        req.session.save(() => res.redirect('/profile'));
    } catch (err) {
        console.error(err);
        res.redirect('/profile?error=Ошибка при загрузке');
    }
});

app.get('/employee/edit/:id', requireAuth, requireAdmin, async (req, res) => {
    try {
        const employeeId = req.params.id;
        const employeeQuery = `
            SELECT с.*, п.логин, п.роль
            FROM Сотрудники с
            LEFT JOIN Пользователи п ON с.id = п.сотрудникId
            WHERE с.id = ${employeeId}
        `;
        const employees = await executeQuery(employeeQuery);
        if (employees.length === 0) return res.status(404).send('Сотрудник не найден');
        res.render('employee-edit', { employee: employees[0], error: null, success: null });
    } catch (err) {
        console.error(err);
        res.status(500).send('Ошибка сервера');
    }
});

app.post('/employee/edit/:id', requireAuth, requireAdmin, async (req, res) => {
    try {
        const employeeId = req.params.id;
        const { фио, отдел, должность, табельныйНомер, телефон, email, логин } = req.body;

        await executeQuery(`
            UPDATE Сотрудники 
            SET фио = '${фио}', отдел = '${отдел}', должность = '${должность || ''}',
                табельныйНомер = '${табельныйНомер}', телефон = '${телефон || ''}', email = '${email}'
            WHERE id = ${employeeId}
        `);
        await executeQuery(`UPDATE Пользователи SET логин = '${логин}' WHERE сотрудникId = ${employeeId}`);
        res.redirect('/employee/' + employeeId + '?success=Данные успешно обновлены');
    } catch (err) {
        console.error(err);
        res.redirect('/employee/' + req.params.id + '?error=Ошибка при обновлении');
    }
});

app.post('/employee/delete/:id', requireAuth, requireAdmin, async (req, res) => {
    try {
        const employeeId = req.params.id;
        const activeIssues = await executeQuery(`SELECT COUNT(*) as count FROM Движения WHERE сотрудникId = ${employeeId} AND датаВозврата IS NULL`);
        if (activeIssues[0].count > 0) {
            return res.status(400).json({ error: 'Нельзя удалить сотрудника с активными выдачами' });
        }
        await executeQuery(`DELETE FROM Движения WHERE сотрудникId = ${employeeId}`);
        await executeQuery(`DELETE FROM Пользователи WHERE сотрудникId = ${employeeId}`);
        await executeQuery(`DELETE FROM Сотрудники WHERE id = ${employeeId}`);
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

async function getNextInventoryNumber() {
    const query = `
        SELECT TOP 1 инвентарныйНомер 
        FROM Предметы 
        WHERE инвентарныйНомер LIKE 'ИН-%' 
        ORDER BY CAST(SUBSTRING(инвентарныйНомер, 4, LEN(инвентарныйНомер)) AS INT) DESC
    `;
    const result = await executeQuery(query);
    if (result.length === 0) return 'ИН-001';
    const lastNumber = result[0].инвентарныйНомер;
    const numPart = parseInt(lastNumber.substring(3));
    const nextNum = numPart + 1;
    return 'ИН-' + String(nextNum).padStart(3, '0');
}

app.get('/item/add', requireAuth, requireAdmin, async (req, res) => {
    try {
        const types = await executeQuery(`SELECT id, название FROM ТипыПредметов ORDER BY название`);
        const nextNumber = await getNextInventoryNumber();
        res.render('item-add', { types, nextNumber, error: null, success: null });
    } catch (err) {
        res.status(500).send('Ошибка сервера');
    }
});

app.post('/item/add', requireAuth, requireAdmin, async (req, res) => {
    try {
        const { наименование, типId, макс_срок_дней } = req.body;
        const инвентарныйНомер = await getNextInventoryNumber();
        await executeQuery(`
            INSERT INTO Предметы (наименование, типId, инвентарныйНомер, статусId, датаСоздания, макс_срок_дней)
            VALUES ('${наименование}', ${типId}, '${инвентарныйНомер}', 1, GETDATE(), ${макс_срок_дней || 14})
        `);
        const types = await executeQuery(`SELECT id, название FROM ТипыПредметов ORDER BY название`);
        const nextNumber = await getNextInventoryNumber();
        res.render('item-add', { types, nextNumber, error: null, success: '✅ Предмет успешно добавлен с номером ' + инвентарныйНомер });
    } catch (err) {
        const types = await executeQuery(`SELECT id, название FROM ТипыПредметов ORDER BY название`);
        const nextNumber = await getNextInventoryNumber();
        res.render('item-add', { types, nextNumber, error: 'Ошибка при добавлении: ' + err.message, success: null });
    }
});


app.get('/item/edit/:id', requireAuth, requireAdmin, async (req, res) => {
    try {
        const itemId = req.params.id;

        const itemQuery = `
            SELECT 
                п.*,
                тп.название as категория,
                сп.название as статус_название
            FROM Предметы п
            JOIN ТипыПредметов тп ON п.типId = тп.id
            JOIN СтатусыПредметов сп ON п.статусId = сп.id
            WHERE п.id = ${itemId}
        `;

        const items = await executeQuery(itemQuery);
        if (items.length === 0) return res.status(404).send('Предмет не найден');
        const item = items[0];

        const categories = await executeQuery(`SELECT id, название FROM ТипыПредметов ORDER BY название`);
        const statuses = await executeQuery(`SELECT id, название FROM СтатусыПредметов ORDER BY id`);

        res.render('item-edit', { item, categories, statuses, error: null, success: null });
    } catch (err) {
        console.error('Ошибка при загрузке предмета:', err);
        res.status(500).send('Ошибка сервера');
    }
});

app.post('/item/edit/:id', requireAuth, requireAdmin, async (req, res) => {
    try {
        const itemId = req.params.id;
        const { наименование, типId, статусId, инвентарныйНомер, макс_срок_дней, техническое_состояние } = req.body;

        await executeQuery(`
            UPDATE Предметы 
            SET наименование = '${наименование}',
                типId = ${типId},
                статусId = ${статусId},
                инвентарныйНомер = '${инвентарныйНомер}',
                макс_срок_дней = ${макс_срок_дней || 14},
                техническое_состояние = '${техническое_состояние || ''}'
            WHERE id = ${itemId}
        `);

        res.json({ success: true, message: 'Данные успешно обновлены' });
    } catch (err) {
        console.error('Ошибка при обновлении:', err);
        res.status(500).json({ error: err.message });
    }
});

app.post('/item/delete/:id', requireAuth, requireAdmin, async (req, res) => {
    try {
        const itemId = req.params.id;

        const itemCheck = await executeQuery(`SELECT статусId FROM Предметы WHERE id = ${itemId}`);
        if (itemCheck.length === 0) return res.status(404).json({ error: 'Предмет не найден' });

        const статусId = itemCheck[0].статусId;
        const статусСписанId = await executeQuery(`SELECT id FROM СтатусыПредметов WHERE название = 'Списан'`);

        if (статусId !== статусСписанId[0].id) {
            return res.status(400).json({ error: 'Можно удалять только предметы со статусом "Списан"' });
        }

        await executeQuery(`DELETE FROM Движения WHERE предметId = ${itemId}`);
        await executeQuery(`DELETE FROM Предметы WHERE id = ${itemId}`);

        res.json({ success: true, message: 'Предмет успешно удален' });
    } catch (err) {
        console.error('Ошибка при удалении предмета:', err);
        res.status(500).json({ error: err.message });
    }
});


app.get('/analytics', requireAuth, requireAdmin, async (req, res) => {
    try {
        const stateStats = await executeQuery(`
            SELECT сп.название as состояние, COUNT(*) as количество
            FROM Предметы п
            JOIN СтатусыПредметов сп ON п.статусId = сп.id
            GROUP BY сп.название ORDER BY количество DESC
        `);

        const popularItems = await executeQuery(`
            SELECT TOP 10
                п.наименование as предмет, тп.название as категория,
                COUNT(д.id) as количество_выдач,
                SUM(CASE WHEN д.датаВозврата IS NULL THEN 1 ELSE 0 END) as сейчас_на_руках,
                п.инвентарныйНомер
            FROM Предметы п
            JOIN ТипыПредметов тп ON п.типId = тп.id
            LEFT JOIN Движения д ON п.id = д.предметId
            GROUP BY п.id, п.наименование, тп.название, п.инвентарныйНомер
            ORDER BY количество_выдач DESC
        `);

        const categoryStats = await executeQuery(`
            SELECT 
                тп.название as категория, COUNT(п.id) as всего_предметов,
                SUM(CASE WHEN п.статусId = 1 THEN 1 ELSE 0 END) as в_наличии,
                SUM(CASE WHEN п.статусId = 2 THEN 1 ELSE 0 END) as выдано,
                SUM(CASE WHEN п.статусId = 6 THEN 1 ELSE 0 END) as забронировано,
                SUM(CASE WHEN п.статусId = 3 THEN 1 ELSE 0 END) as на_ремонте,
                SUM(CASE WHEN п.статусId = 4 THEN 1 ELSE 0 END) as списано
            FROM ТипыПредметов тп
            LEFT JOIN Предметы п ON тп.id = п.типId
            GROUP BY тп.название ORDER BY тп.название
        `);

        const totalStats = await executeQuery(`
            SELECT 
                (SELECT COUNT(*) FROM Предметы) as всего_предметов,
                (SELECT COUNT(*) FROM Предметы WHERE статусId = 1) as в_наличии,
                (SELECT COUNT(*) FROM Предметы WHERE статусId = 2) as выдано,
                (SELECT COUNT(*) FROM Предметы WHERE статусId = 6) as забронировано,
                (SELECT COUNT(*) FROM Предметы WHERE статусId = 3) as на_ремонте,
                (SELECT COUNT(*) FROM Предметы WHERE статусId = 4) as списано,
                (SELECT COUNT(*) FROM Движения) as всего_выдач,
                (SELECT COUNT(*) FROM Движения WHERE датаВозврата IS NULL) as активных_выдач,
                (SELECT COUNT(*) FROM Движения WHERE статус = 'Просрочено') as просрочено
        `);

        const attentionItems = await executeQuery(`
            SELECT 
                п.id, п.наименование as предмет, тп.название as категория,
                сп.название as состояние, п.инвентарныйНомер, п.техническое_состояние,
                CASE 
                    WHEN сп.название = 'На ремонте' THEN 'Требуется ремонт'
                    WHEN сп.название = 'Списан' THEN 'Требуется списание'
                    ELSE 'В норме'
                END as внимание
            FROM Предметы п
            JOIN ТипыПредметов тп ON п.типId = тп.id
            JOIN СтатусыПредметов сп ON п.статусId = сп.id
            WHERE сп.название IN ('На ремонте', 'Списан')
            ORDER BY сп.название
        `);

        const activeEmployees = await executeQuery(`
            SELECT TOP 5
                с.фио as сотрудник, с.отдел,
                COUNT(д.id) as всего_выдач,
                COUNT(CASE WHEN д.датаВозврата IS NULL THEN 1 END) as на_руках,
                COUNT(CASE WHEN д.статус = 'Просрочено' THEN 1 END) as просрочено
            FROM Сотрудники с
            JOIN Движения д ON с.id = д.сотрудникId
            GROUP BY с.id, с.фио, с.отдел
            ORDER BY всего_выдач DESC
        `);

        res.render('analytics', {
            stateStats: stateStats || [],
            popularItems: popularItems || [],
            categoryStats: categoryStats || [],
            totalStats: (totalStats && totalStats[0]) ? totalStats[0] : {},
            attentionItems: attentionItems || [],
            activeEmployees: activeEmployees || []
        });
    } catch (err) {
        console.error('Ошибка в аналитике:', err);
        res.status(500).send('Ошибка при загрузке аналитики: ' + err.message);
    }
});

app.get('/api/settings', requireAuth, async (req, res) => {
    try {
        let settings = await executeQuery(`
            SELECT цвет_темы, размер_шрифта
            FROM НастройкиПользователя 
            WHERE пользовательId = ${req.session.user.id}
        `);

        if (settings.length === 0) {
            await executeQuery(`
                INSERT INTO НастройкиПользователя (пользовательId, цвет_темы, размер_шрифта)
                VALUES (${req.session.user.id}, 'orange', 'medium')
            `);
            settings = [{ цвет_темы: 'orange', размер_шрифта: 'medium' }];
        }

        res.json(settings[0]);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/settings', requireAuth, async (req, res) => {
    try {
        const { цвет_темы, размер_шрифта } = req.body;

        await executeQuery(`
            UPDATE НастройкиПользователя 
            SET цвет_темы = '${цвет_темы || 'orange'}',
                размер_шрифта = '${размер_шрифта || 'medium'}'
            WHERE пользовательId = ${req.session.user.id}
        `);

        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.get('/settings', requireAuth, async (req, res) => {
    try {
        let settingsResult = await executeQuery(`
            SELECT цвет_темы, размер_шрифта
            FROM НастройкиПользователя 
            WHERE пользовательId = ${req.session.user.id}
        `);

        let settings;
        if (settingsResult.length === 0) {
            await executeQuery(`
                INSERT INTO НастройкиПользователя (пользовательId, цвет_темы, размер_шрифта)
                VALUES (${req.session.user.id}, 'orange', 'medium')
            `);
            settings = { цвет_темы: 'orange', размер_шрифта: 'medium' };
        } else {
            settings = settingsResult[0];
        }

        res.render('settings', { settings: settings });
    } catch (err) {
        console.error('Ошибка загрузки настроек:', err);
        res.status(500).send('Ошибка загрузки настроек');
    }
});

app.get('/api/item-details/:id', requireAuth, async (req, res) => {
    try {
        const itemId = req.params.id;

        const itemQuery = `
            SELECT 
                п.id,
                п.наименование,
                п.инвентарныйНомер,
                п.макс_срок_дней,
                п.техническое_состояние,
                тп.название as тип,
                сп.название as статус,
                (SELECT TOP 1 с.фио 
                 FROM Движения д 
                 JOIN Сотрудники с ON д.сотрудникId = с.id 
                 WHERE д.предметId = п.id AND д.датаВозврата IS NULL
                ) as текущий_держатель
            FROM Предметы п
            JOIN ТипыПредметов тп ON п.типId = тп.id
            JOIN СтатусыПредметов сп ON п.статусId = сп.id
            WHERE п.id = ${itemId}
        `;

        const historyQuery = `
            SELECT TOP 10
                с.фио as сотрудник,
                д.датаВыдачи,
                д.датаВозврата,
                д.плановаяДатаВозврата,
                д.статус
            FROM Движения д
            JOIN Сотрудники с ON д.сотрудникId = с.id
            WHERE д.предметId = ${itemId}
            ORDER BY д.датаВыдачи DESC
        `;
        
        const itemResult = await executeQuery(itemQuery);
        if (itemResult.length === 0) {
            return res.status(404).json({ error: 'Предмет не найден' });
        }
        
        const historyResult = await executeQuery(historyQuery);
        
        res.json({
            ...itemResult[0],
            history: historyResult
        });
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/item-defects/:id', requireAuth, requireAdmin, async (req, res) => {
    try {
        const itemId = req.params.id;
        const { техническое_состояние } = req.body;
        
        await executeQuery(`
            UPDATE Предметы 
            SET техническое_состояние = '${техническое_состояние.replace(/'/g, "''")}'
            WHERE id = ${itemId}
        `);
        
        res.json({ success: true });
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: err.message });
    }
});

app.listen(port, () => {
    console.log(`🚀 Сервер запущен на http://localhost:${port}`);
});
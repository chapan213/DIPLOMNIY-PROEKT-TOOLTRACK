
CREATE TABLE ТипыПредметов (
    id INT IDENTITY(1,1) PRIMARY KEY,
    название NVARCHAR(50) NOT NULL
);
GO

CREATE TABLE СтатусыПредметов (
    id INT IDENTITY(1,1) PRIMARY KEY,
    название NVARCHAR(30) NOT NULL
);
GO

CREATE TABLE Сотрудники (
    id INT IDENTITY(1,1) PRIMARY KEY,
    фио NVARCHAR(100) NOT NULL,
    отдел NVARCHAR(50) NOT NULL,
    табельныйНомер NVARCHAR(20) UNIQUE NOT NULL,
    активен BIT DEFAULT 1,
    фото VARBINARY(MAX) NULL,
    должность NVARCHAR(100) NULL,
    телефон NVARCHAR(20) NULL,
    email NVARCHAR(100) NULL,
    фото_url NVARCHAR(500) NULL
);
GO

CREATE TABLE Пользователи (
    id INT IDENTITY(1,1) PRIMARY KEY,
    сотрудникId INT NULL,
    логин NVARCHAR(50) UNIQUE NOT NULL,
    пароль NVARCHAR(100) NOT NULL,
    роль NVARCHAR(20) NOT NULL DEFAULT 'Сотрудник',
    email NVARCHAR(100) NULL,
    аватар_url NVARCHAR(500) NULL,
    дата_создания DATETIME DEFAULT GETDATE(),
    последний_вход DATETIME NULL,
    CONSTRAINT FK_Пользователи_Сотрудники FOREIGN KEY (сотрудникId) REFERENCES Сотрудники(id),
    CONSTRAINT CK_Роль CHECK (роль IN ('Администратор', 'Сотрудник'))
);
GO

CREATE TABLE НастройкиПользователя (
    id INT IDENTITY(1,1) PRIMARY KEY,
    пользовательId INT NOT NULL,
    цвет_темы NVARCHAR(20) DEFAULT 'orange',
    размер_шрифта NVARCHAR(10) DEFAULT 'medium',
    компактный_режим BIT DEFAULT 0,
    CONSTRAINT FK_НастройкиПользователя_Пользователи FOREIGN KEY (пользовательId) REFERENCES Пользователи(id)
);
GO

CREATE TABLE Предметы (
    id INT IDENTITY(1,1) PRIMARY KEY,
    наименование NVARCHAR(100) NOT NULL,
    типId INT NOT NULL,
    инвентарныйНомер NVARCHAR(50) UNIQUE NOT NULL,
    статусId INT NOT NULL,
    датаСоздания DATETIME DEFAULT GETDATE(),
    макс_срок_дней INT NULL,
    описание NVARCHAR(500) NULL,
    техническое_состояние NVARCHAR(500) NULL,
    CONSTRAINT FK_Предметы_ТипыПредметов FOREIGN KEY (типId) REFERENCES ТипыПредметов(id),
    CONSTRAINT FK_Предметы_СтатусыПредметов FOREIGN KEY (статусId) REFERENCES СтатусыПредметов(id)
);
GO

CREATE TABLE Движения (
    id INT IDENTITY(1,1) PRIMARY KEY,
    сотрудникId INT NOT NULL,
    предметId INT NOT NULL,
    датаВыдачи DATETIME DEFAULT GETDATE(),
    плановаяДатаВозврата DATETIME NOT NULL,
    датаВозврата DATETIME NULL,
    статус NVARCHAR(20) DEFAULT 'Выдано',
    CONSTRAINT FK_Движения_Сотрудники FOREIGN KEY (сотрудникId) REFERENCES Сотрудники(id),
    CONSTRAINT FK_Движения_Предметы FOREIGN KEY (предметId) REFERENCES Предметы(id),
    CONSTRAINT CK_СтатусДвижения CHECK (статус IN ('Выдано', 'Возвращено', 'Просрочено', 'Забронировано'))
);
GO

INSERT INTO ТипыПредметов (название) VALUES
('Ручной инструмент'),
('Электроинструмент'),
('Спецодежда'),
('Средства защиты'),
('Оснастка');
GO

INSERT INTO СтатусыПредметов (название) VALUES
('В наличии'),
('Выдан'),
('На ремонте'),
('Списан'),
('Забронирован');
GO

CREATE INDEX IX_Движения_сотрудникId ON Движения(сотрудникId);
CREATE INDEX IX_Движения_предметId ON Движения(предметId);
CREATE INDEX IX_Движения_статус ON Движения(статус);
CREATE INDEX IX_Движения_датаВозврата ON Движения(датаВозврата);
CREATE INDEX IX_Предметы_инвентарныйНомер ON Предметы(инвентарныйНомер);
CREATE INDEX IX_Пользователи_логин ON Пользователи(логин);
GO

CREATE UNIQUE NONCLUSTERED INDEX UQ_Пользователи_логин ON Пользователи(логин);
CREATE UNIQUE NONCLUSTERED INDEX UQ_Предметы_инвентарныйНомер ON Предметы(инвентарныйНомер);
CREATE UNIQUE NONCLUSTERED INDEX UQ_Сотрудники_табельныйНомер ON Сотрудники(табельныйНомер);
GO
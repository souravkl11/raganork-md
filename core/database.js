// Copyright (C) 2021-2026 Sourav K (souravkl11)
//
// Part of Raganork-MD, free software under version 3 of the GNU General Public
// License with additional terms. See the LICENSE and NOTICE files.

const { DataTypes } = require('sequelize');
const { logger, sequelize } = require('../config');

const WhatsappSession = sequelize.define('WhatsappSession', {
    sessionId: {
        type: DataTypes.STRING,
        primaryKey: true,
        allowNull: false
    },
    sessionData: {
        type: DataTypes.TEXT,
        allowNull: true,
        get() {
            const rawValue = this.getDataValue('sessionData');
            try {
                return rawValue ? JSON.parse(rawValue) : null;
            } catch (e) {
                logger.error({ session: this.getDataValue('sessionId'), err: e }, `Error parsing sessionData from DB`);
                return null;
            }
        },
        set(value) {
            try {
                this.setDataValue('sessionData', value ? JSON.stringify(value) : null);
            } catch (e) {
                logger.error({ session: this.getDataValue('sessionId') || (value && value.sessionIdFromPayload), err: e }, `Error stringifying sessionData for DB`);
                this.setDataValue('sessionData', null);
            }
        }
    },
    creds: {
        type: DataTypes.TEXT,
        allowNull: true
    },
    storageVersion: {
        type: DataTypes.INTEGER,
        allowNull: true
    }
});

const WhatsappSessionKey = sequelize.define('WhatsappSessionKey', {
    sessionId: {
        type: DataTypes.STRING,
        primaryKey: true,
        allowNull: false
    },
    keyName: {
        type: DataTypes.STRING,
        primaryKey: true,
        allowNull: false
    },
    value: {
        type: DataTypes.TEXT,
        allowNull: false
    }
}, {
    timestamps: false,
    indexes: [{ fields: ['sessionId'] }]
});

// sync() never alters, so add newer columns by hand
async function ensureColumns(model, columns) {
    const queryInterface = sequelize.getQueryInterface();
    const tableName = model.getTableName();
    const description = await queryInterface.describeTable(tableName);
    for (const [name, spec] of Object.entries(columns)) {
        if (!description[name]) {
            logger.info(`Adding column '${name}' to '${tableName}'`);
            await queryInterface.addColumn(tableName, name, spec);
        }
    }
}

const BotVariable = sequelize.define('BotVariable', {
    key: {
        type: DataTypes.STRING,
        primaryKey: true,
        allowNull: false,
        unique: true,
        comment: 'The name of the bot variable (e.g., HANDLERS, BOT_NAME)'
    },
    value: {
        type: DataTypes.TEXT,
        allowNull: true,
        comment: 'The value of the bot variable'
    },

}, {
    tableName: 'bot_variables',
    timestamps: true
});

const SessionVariable = sequelize.define('SessionVariable', {
    accountId: {
        type: DataTypes.STRING,
        primaryKey: true,
        allowNull: false
    },
    key: {
        type: DataTypes.STRING,
        primaryKey: true,
        allowNull: false
    },
    value: {
        type: DataTypes.TEXT,
        allowNull: true
    }
}, {
    tableName: 'session_variables',
    timestamps: true
});

let initializing = null;
function initializeDatabase() {
    if (!initializing) initializing = runInitializeDatabase();
    return initializing;
}

async function runInitializeDatabase() {
    try {
        await sequelize.authenticate();
        logger.info('Database connection established.');
        await WhatsappSession.sync();
        await ensureColumns(WhatsappSession, {
            creds: { type: DataTypes.TEXT, allowNull: true },
            storageVersion: { type: DataTypes.INTEGER, allowNull: true },
        });
        await WhatsappSessionKey.sync();
        logger.info('WhatsappSession tables synced.');

        await BotVariable.sync();
        await SessionVariable.sync();
        logger.info('BotVariable and SessionVariable tables synced.');

    } catch (error) {
        logger.error('DB initialization error:', error);
        throw error;
    }
}

async function migrateSudoToLID(client) {
    const config = require('../config');
    
    if (config.SUDO && config.SUDO.trim() && !config.SUDO_MAP) {
        try {
            const phoneNumbers = config.SUDO.split(',').map(n => n.trim()).filter(n => n);
            const lids = [];
            
            logger.info(`Migrating ${phoneNumbers.length} SUDO phone numbers to LIDs...`);
            
            for (const phone of phoneNumbers) {
                try {
                    const jid = phone.includes('@') ? phone : `${phone}@s.whatsapp.net`;
                    const lid = await client.signalRepository.lidMapping.getLIDForPN(jid);
                    
                    if (lid) {
                        lids.push(lid);
                        logger.info(`Migrated ${phone} -> ${lid}`);
                    } else {
                        logger.warn(`Could not get LID for ${phone}, skipping`);
                    }
                } catch (e) {
                    logger.error(`Error migrating ${phone}:`, e.message);
                }
            }
            
            if (lids.length > 0) {
                await require('./config/store').set('SUDO_MAP', JSON.stringify(lids), { persist: true });
                logger.info(`Successfully migrated ${lids.length} SUDO entries to SUDO_MAP`);
            }
        } catch (error) {
            logger.error('SUDO migration error:', error);
        }
    }
}

module.exports = {
    sequelize,
    WhatsappSession,
    WhatsappSessionKey,
    BotVariable,
    SessionVariable,
    ensureColumns,
    initializeDatabase,
    migrateSudoToLID
};

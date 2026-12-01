// Copyright (C) 2021-2026 Sourav K (souravkl11)
//
// Part of Raganork-MD, free software under version 3 of the GNU General Public
// License with additional terms. See the LICENSE and NOTICE files.

const { sequelize } = require("../index");
const { DataTypes } = require("sequelize");

const PluginDB = sequelize.define("Plugin", {
  name: {
    type: DataTypes.STRING,
    allowNull: false,
  },
  url: {
    type: DataTypes.TEXT,
    allowNull: false,
  },
});

async function installPlugin(address, file) {
  const rows = await PluginDB.findAll({ where: { name: file } });
  if (!rows.length) return await PluginDB.create({ url: address, name: file });
  const [keep, ...extra] = rows;
  for (const row of extra) await row.destroy();
  if (keep.url !== address) await keep.update({ url: address });
  return keep;
}
module.exports = { PluginDB: PluginDB, installPlugin: installPlugin };

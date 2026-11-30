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
  var Plugin = await PluginDB.findAll({
    where: { url: address },
  });

  if (Plugin.length >= 1) {
    return false;
  } else {
    return await PluginDB.create({ url: address, name: file });
  }
}
module.exports = { PluginDB: PluginDB, installPlugin: installPlugin };

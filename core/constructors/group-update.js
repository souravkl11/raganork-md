// Copyright (C) 2021-2026 Sourav K (souravkl11)
//
// Part of Raganork-MD, free software under version 3 of the GNU General Public
// License with additional terms. See the LICENSE and NOTICE files.

const Base = require("./base");

class GroupUpdate extends Base {
  constructor(client, data) {
    super(client);
    if (data) this._patch(data);
  }

  _patch(data) {
    this.jid = data.id;
    this.action = data.action;

    this.participant = data.participants || [];

    this.from = data.author || null;

    return super._patch(data);
  }
}

module.exports = GroupUpdate;

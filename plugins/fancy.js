// Copyright (C) 2021-2026 Sourav K (souravkl11)
//
// Part of Raganork-MD, free software under version 3 of the GNU General Public
// License with additional terms. See the LICENSE and NOTICE files.

const { Module } = require('../main');
const { fancy } = require('./utils');
const { getString } = require("./utils/lang");
const Lang = getString("fancy");
Module({
     pattern: 'fancy ?(.*)',
     use: 'utility',
     desc: Lang.DESC
 }, (async (message, match) => {
     if (!match[1] && !message.reply_message.message) return await message.sendReply(Lang.USAGE+String.fromCharCode(8206).repeat(4001)+fancy.list(Lang.SAMPLE,fancy));
    const lead = match[1].match(/^\s*(\d+)(?:\s+([\s\S]*))?$/)
    const id = lead?.[1]
    const text = lead ? lead[2] || '' : match[1]
     try {
        if (id === undefined && !message.reply_message){
            return await message.sendReply(fancy.list(match[1],fancy));
        }
        return await message.sendReply(fancy.apply(fancy[parseInt(id)-1],text || message.reply_message.text))    
    } catch {
        return await message.sendReply(Lang.NO_STYLE)
     }
 }));
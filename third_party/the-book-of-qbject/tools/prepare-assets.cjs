'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');

const project = path.resolve(__dirname,'..');
const publicAssets = path.join(project,'public/img/daygrove');

async function prepare() {
	const textures = [
		'desk.svg',
		'page.svg',
		'cover.svg',
		'edge.svg',
		'spine.svg',
	];
	await Promise.all(textures.map(texture => fs.access(path.join(publicAssets,texture))));
}

prepare().catch(error=>{
	console.error('Unable to prepare the local Qbject book textures: '+error.message);
	process.exitCode=1;
});

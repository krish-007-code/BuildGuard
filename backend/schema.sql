-- BuildGuard AI Canonical Schema DDL
-- Generated from SQLAlchemy metadata (compatible with SQLite & PostgreSQL)

-- === SQLite DDL ===
CREATE TABLE users (
	id VARCHAR(36) NOT NULL, 
	email VARCHAR(255) NOT NULL, 
	full_name VARCHAR(120) NOT NULL, 
	role VARCHAR(24) NOT NULL, 
	hashed_password VARCHAR(255) NOT NULL, 
	is_active BOOLEAN NOT NULL, 
	email_verified BOOLEAN DEFAULT '0' NOT NULL, 
	failed_login_attempts INTEGER DEFAULT '0' NOT NULL, 
	locked_until DATETIME, 
	token_valid_after DATETIME, 
	daily_ai_date VARCHAR(16), 
	daily_ai_count INTEGER DEFAULT '0' NOT NULL, 
	external_ai_consent BOOLEAN DEFAULT '0' NOT NULL, 
	otp_code_hash VARCHAR(128), 
	otp_expires_at DATETIME, 
	otp_purpose VARCHAR(24), 
	created_at DATETIME NOT NULL, 
	PRIMARY KEY (id)
);
CREATE UNIQUE INDEX ix_users_email ON users (email);
CREATE INDEX ix_users_role ON users (role);

CREATE TABLE projects (
	id VARCHAR(64) NOT NULL, 
	name VARCHAR(200) NOT NULL, 
	category VARCHAR(120) NOT NULL, 
	type_tag VARCHAR(64) NOT NULL, 
	location VARCHAR(200) NOT NULL, 
	client VARCHAR(200) NOT NULL, 
	footprint_shape VARCHAR(32) NOT NULL, 
	foundation_type VARCHAR(32) NOT NULL, 
	structural_system VARCHAR(32) NOT NULL, 
	plot_width FLOAT NOT NULL, 
	plot_depth FLOAT NOT NULL, 
	show_crane BOOLEAN NOT NULL, 
	is_demo BOOLEAN NOT NULL, 
	is_sample BOOLEAN DEFAULT '0' NOT NULL, 
	reconstruction_confidence FLOAT, 
	accuracy_note TEXT, 
	photo_path VARCHAR(512), 
	health_score FLOAT NOT NULL, 
	progress_4d FLOAT NOT NULL, 
	rms_error_mm FLOAT, 
	telemetry_json JSON NOT NULL, 
	trend_4d_json JSON NOT NULL, 
	created_by VARCHAR(36), 
	created_at DATETIME NOT NULL, 
	updated_at DATETIME NOT NULL, 
	PRIMARY KEY (id), 
	FOREIGN KEY(created_by) REFERENCES users (id) ON DELETE SET NULL
);
CREATE INDEX ix_projects_is_demo ON projects (is_demo);
CREATE INDEX ix_projects_is_sample ON projects (is_sample);
CREATE INDEX ix_projects_name ON projects (name);
CREATE INDEX ix_projects_type_tag ON projects (type_tag);

CREATE TABLE revoked_tokens (
	jti VARCHAR(64) NOT NULL, 
	user_id VARCHAR(36), 
	expires_at DATETIME NOT NULL, 
	revoked_at DATETIME NOT NULL, 
	PRIMARY KEY (jti), 
	FOREIGN KEY(user_id) REFERENCES users (id) ON DELETE CASCADE
);
CREATE INDEX ix_revoked_tokens_expires_at ON revoked_tokens (expires_at);
CREATE INDEX ix_revoked_tokens_user_id ON revoked_tokens (user_id);

CREATE TABLE audit_log (
	id VARCHAR(36) NOT NULL, 
	project_id VARCHAR(64), 
	user_id VARCHAR(36), 
	action VARCHAR(64) NOT NULL, 
	entity_type VARCHAR(64) NOT NULL, 
	entity_id VARCHAR(64), 
	details_json JSON NOT NULL, 
	created_at DATETIME NOT NULL, 
	PRIMARY KEY (id), 
	FOREIGN KEY(project_id) REFERENCES projects (id) ON DELETE CASCADE, 
	FOREIGN KEY(user_id) REFERENCES users (id) ON DELETE SET NULL
);
CREATE INDEX ix_audit_log_action ON audit_log (action);
CREATE INDEX ix_audit_log_project_id ON audit_log (project_id);
CREATE INDEX ix_audit_log_user_id ON audit_log (user_id);
CREATE INDEX ix_audit_project_created ON audit_log (project_id, created_at);

CREATE TABLE background_jobs (
	id VARCHAR(36) NOT NULL, 
	project_id VARCHAR(64), 
	user_id VARCHAR(36), 
	job_type VARCHAR(48) NOT NULL, 
	status VARCHAR(24) NOT NULL, 
	progress_pct INTEGER DEFAULT '0' NOT NULL, 
	message VARCHAR(240) NOT NULL, 
	result_json JSON NOT NULL, 
	error_message TEXT, 
	attempts INTEGER DEFAULT '0' NOT NULL, 
	created_at DATETIME NOT NULL, 
	updated_at DATETIME NOT NULL, 
	PRIMARY KEY (id), 
	FOREIGN KEY(project_id) REFERENCES projects (id) ON DELETE CASCADE, 
	FOREIGN KEY(user_id) REFERENCES users (id) ON DELETE SET NULL
);
CREATE INDEX ix_background_jobs_job_type ON background_jobs (job_type);
CREATE INDEX ix_background_jobs_project_id ON background_jobs (project_id);
CREATE INDEX ix_background_jobs_status ON background_jobs (status);
CREATE INDEX ix_background_jobs_user_id ON background_jobs (user_id);

CREATE TABLE bim_models (
	id VARCHAR(36) NOT NULL, 
	project_id VARCHAR(64) NOT NULL, 
	name VARCHAR(200) NOT NULL, 
	file_path VARCHAR(512) NOT NULL, 
	file_format VARCHAR(16) NOT NULL, 
	file_size_bytes INTEGER NOT NULL, 
	schema_version VARCHAR(32), 
	element_count INTEGER NOT NULL, 
	level_count INTEGER NOT NULL, 
	parse_status VARCHAR(32) NOT NULL, 
	parse_error TEXT, 
	created_by VARCHAR(36), 
	created_at DATETIME NOT NULL, 
	PRIMARY KEY (id), 
	FOREIGN KEY(project_id) REFERENCES projects (id) ON DELETE CASCADE, 
	FOREIGN KEY(created_by) REFERENCES users (id) ON DELETE SET NULL
);
CREATE INDEX ix_bim_models_parse_status ON bim_models (parse_status);
CREATE INDEX ix_bim_models_project_id ON bim_models (project_id);

CREATE TABLE project_members (
	id VARCHAR(36) NOT NULL, 
	project_id VARCHAR(64) NOT NULL, 
	user_id VARCHAR(36) NOT NULL, 
	role VARCHAR(24) DEFAULT 'viewer' NOT NULL, 
	invited_by VARCHAR(36), 
	created_at DATETIME NOT NULL, 
	PRIMARY KEY (id), 
	FOREIGN KEY(project_id) REFERENCES projects (id) ON DELETE CASCADE, 
	FOREIGN KEY(user_id) REFERENCES users (id) ON DELETE CASCADE, 
	FOREIGN KEY(invited_by) REFERENCES users (id) ON DELETE SET NULL
);
CREATE UNIQUE INDEX ix_project_members_proj_user ON project_members (project_id, user_id);
CREATE INDEX ix_project_members_project_id ON project_members (project_id);
CREATE INDEX ix_project_members_user_id ON project_members (user_id);

CREATE TABLE reports (
	id VARCHAR(36) NOT NULL, 
	project_id VARCHAR(64) NOT NULL, 
	title VARCHAR(200) NOT NULL, 
	file_path VARCHAR(512) NOT NULL, 
	reviewer_name VARCHAR(120) NOT NULL, 
	is_demo BOOLEAN NOT NULL, 
	summary_json JSON NOT NULL, 
	created_by VARCHAR(36), 
	created_at DATETIME NOT NULL, 
	PRIMARY KEY (id), 
	FOREIGN KEY(project_id) REFERENCES projects (id) ON DELETE CASCADE, 
	FOREIGN KEY(created_by) REFERENCES users (id) ON DELETE SET NULL
);
CREATE INDEX ix_reports_project_id ON reports (project_id);

CREATE TABLE scans (
	id VARCHAR(36) NOT NULL, 
	project_id VARCHAR(64) NOT NULL, 
	name VARCHAR(200) NOT NULL, 
	file_path VARCHAR(512) NOT NULL, 
	file_format VARCHAR(16) NOT NULL, 
	file_size_bytes INTEGER NOT NULL, 
	point_count INTEGER NOT NULL, 
	octree_dir VARCHAR(512), 
	bounds_json JSON NOT NULL, 
	noise_sigma_mm FLOAT, 
	upload_status VARCHAR(32) NOT NULL, 
	created_by VARCHAR(36), 
	created_at DATETIME NOT NULL, 
	PRIMARY KEY (id), 
	FOREIGN KEY(project_id) REFERENCES projects (id) ON DELETE CASCADE, 
	FOREIGN KEY(created_by) REFERENCES users (id) ON DELETE SET NULL
);
CREATE INDEX ix_scans_project_id ON scans (project_id);
CREATE INDEX ix_scans_upload_status ON scans (upload_status);

CREATE TABLE settings (
	id VARCHAR(36) NOT NULL, 
	project_id VARCHAR(64), 
	match_threshold_mm FLOAT NOT NULL, 
	minor_threshold_mm FLOAT NOT NULL, 
	min_coverage_ratio FLOAT NOT NULL, 
	max_noise_mm FLOAT NOT NULL, 
	units VARCHAR(16) NOT NULL, 
	updated_by VARCHAR(36), 
	updated_at DATETIME NOT NULL, 
	PRIMARY KEY (id), 
	FOREIGN KEY(project_id) REFERENCES projects (id) ON DELETE CASCADE, 
	FOREIGN KEY(updated_by) REFERENCES users (id) ON DELETE SET NULL
);
CREATE UNIQUE INDEX ix_settings_project_id ON settings (project_id);

CREATE TABLE alignment_runs (
	id VARCHAR(36) NOT NULL, 
	project_id VARCHAR(64) NOT NULL, 
	bim_model_id VARCHAR(36), 
	scan_id VARCHAR(36) NOT NULL, 
	method VARCHAR(48) NOT NULL, 
	status VARCHAR(24) NOT NULL, 
	progress_pct INTEGER NOT NULL, 
	fitness FLOAT, 
	inlier_rmse_m FLOAT, 
	transform_matrix_json JSON NOT NULL, 
	manual_points_json JSON, 
	duration_ms INTEGER, 
	error_message TEXT, 
	created_by VARCHAR(36), 
	created_at DATETIME NOT NULL, 
	PRIMARY KEY (id), 
	FOREIGN KEY(project_id) REFERENCES projects (id) ON DELETE CASCADE, 
	FOREIGN KEY(bim_model_id) REFERENCES bim_models (id) ON DELETE SET NULL, 
	FOREIGN KEY(scan_id) REFERENCES scans (id) ON DELETE CASCADE, 
	FOREIGN KEY(created_by) REFERENCES users (id) ON DELETE SET NULL
);
CREATE INDEX ix_alignment_runs_bim_model_id ON alignment_runs (bim_model_id);
CREATE INDEX ix_alignment_runs_project_id ON alignment_runs (project_id);
CREATE INDEX ix_alignment_runs_scan_id ON alignment_runs (scan_id);
CREATE INDEX ix_alignment_runs_status ON alignment_runs (status);

CREATE TABLE build_designs (
	id VARCHAR(36) NOT NULL, 
	project_id VARCHAR(64) NOT NULL, 
	name VARCHAR(200) NOT NULL, 
	footprint_shape VARCHAR(32) NOT NULL, 
	foundation_type VARCHAR(32) NOT NULL, 
	structural_system VARCHAR(32) NOT NULL, 
	plot_width FLOAT NOT NULL, 
	plot_depth FLOAT NOT NULL, 
	floors_json JSON NOT NULL, 
	rough_concrete_m3 FLOAT NOT NULL, 
	rough_steel_tons FLOAT NOT NULL, 
	gross_floor_area_m2 FLOAT NOT NULL, 
	promoted_bim_model_id VARCHAR(36), 
	created_by VARCHAR(36), 
	created_at DATETIME NOT NULL, 
	updated_at DATETIME NOT NULL, 
	PRIMARY KEY (id), 
	FOREIGN KEY(project_id) REFERENCES projects (id) ON DELETE CASCADE, 
	FOREIGN KEY(promoted_bim_model_id) REFERENCES bim_models (id) ON DELETE SET NULL, 
	FOREIGN KEY(created_by) REFERENCES users (id) ON DELETE SET NULL
);
CREATE INDEX ix_build_designs_project_id ON build_designs (project_id);

CREATE TABLE levels (
	id VARCHAR(64) NOT NULL, 
	project_id VARCHAR(64) NOT NULL, 
	bim_model_id VARCHAR(36), 
	ifc_global_id VARCHAR(64), 
	floor_number INTEGER NOT NULL, 
	name VARCHAR(120) NOT NULL, 
	elevation_m FLOAT NOT NULL, 
	height_m FLOAT NOT NULL, 
	scale FLOAT NOT NULL, 
	stage VARCHAR(32) NOT NULL, 
	created_at DATETIME NOT NULL, 
	PRIMARY KEY (id), 
	FOREIGN KEY(project_id) REFERENCES projects (id) ON DELETE CASCADE, 
	FOREIGN KEY(bim_model_id) REFERENCES bim_models (id) ON DELETE CASCADE
);
CREATE INDEX ix_levels_bim_model_id ON levels (bim_model_id);
CREATE INDEX ix_levels_ifc_global_id ON levels (ifc_global_id);
CREATE INDEX ix_levels_project_id ON levels (project_id);

CREATE TABLE elements (
	id VARCHAR(64) NOT NULL, 
	project_id VARCHAR(64) NOT NULL, 
	bim_model_id VARCHAR(36), 
	level_id VARCHAR(64), 
	ifc_global_id VARCHAR(64), 
	ifc_type VARCHAR(64) NOT NULL, 
	category VARCHAR(64) NOT NULL, 
	name VARCHAR(200) NOT NULL, 
	planned_x FLOAT NOT NULL, 
	planned_y FLOAT NOT NULL, 
	planned_z FLOAT NOT NULL, 
	dim_x FLOAT NOT NULL, 
	dim_y FLOAT NOT NULL, 
	dim_z FLOAT NOT NULL, 
	bbox_json JSON NOT NULL, 
	properties_json JSON NOT NULL, 
	mesh_ref VARCHAR(255), 
	created_at DATETIME NOT NULL, 
	PRIMARY KEY (id), 
	FOREIGN KEY(project_id) REFERENCES projects (id) ON DELETE CASCADE, 
	FOREIGN KEY(bim_model_id) REFERENCES bim_models (id) ON DELETE CASCADE, 
	FOREIGN KEY(level_id) REFERENCES levels (id) ON DELETE SET NULL
);
CREATE INDEX ix_elements_bim_model_id ON elements (bim_model_id);
CREATE INDEX ix_elements_ifc_global_id ON elements (ifc_global_id);
CREATE INDEX ix_elements_level_id ON elements (level_id);
CREATE INDEX ix_elements_project_category ON elements (project_id, category);
CREATE INDEX ix_elements_project_id ON elements (project_id);
CREATE INDEX ix_elements_project_level ON elements (project_id, level_id);

CREATE TABLE deviations (
	id VARCHAR(36) NOT NULL, 
	project_id VARCHAR(64) NOT NULL, 
	element_id VARCHAR(64) NOT NULL, 
	scan_id VARCHAR(36) NOT NULL, 
	alignment_run_id VARCHAR(36) NOT NULL, 
	signed_offset_mm FLOAT, 
	abs_offset_mm FLOAT, 
	scanned_x FLOAT, 
	scanned_y FLOAT, 
	scanned_z FLOAT, 
	scan_noise_mm FLOAT, 
	coverage_ratio FLOAT NOT NULL, 
	point_count_near INTEGER NOT NULL, 
	status VARCHAR(24) NOT NULL, 
	computed_at DATETIME NOT NULL, 
	PRIMARY KEY (id), 
	FOREIGN KEY(project_id) REFERENCES projects (id) ON DELETE CASCADE, 
	FOREIGN KEY(element_id) REFERENCES elements (id) ON DELETE CASCADE, 
	FOREIGN KEY(scan_id) REFERENCES scans (id) ON DELETE CASCADE, 
	FOREIGN KEY(alignment_run_id) REFERENCES alignment_runs (id) ON DELETE CASCADE
);
CREATE INDEX ix_deviations_alignment_run_id ON deviations (alignment_run_id);
CREATE INDEX ix_deviations_elem_scan_run ON deviations (element_id, scan_id, alignment_run_id);
CREATE INDEX ix_deviations_element_id ON deviations (element_id);
CREATE INDEX ix_deviations_project_id ON deviations (project_id);
CREATE INDEX ix_deviations_run_status ON deviations (alignment_run_id, status);
CREATE INDEX ix_deviations_scan_id ON deviations (scan_id);
CREATE INDEX ix_deviations_status ON deviations (status);

CREATE TABLE photos (
	id VARCHAR(36) NOT NULL, 
	project_id VARCHAR(64) NOT NULL, 
	element_id VARCHAR(64), 
	title VARCHAR(200) NOT NULL, 
	location_label VARCHAR(200) NOT NULL, 
	file_path VARCHAR(512) NOT NULL, 
	width_px INTEGER NOT NULL, 
	height_px INTEGER NOT NULL, 
	uploaded_by VARCHAR(36), 
	created_at DATETIME NOT NULL, 
	PRIMARY KEY (id), 
	FOREIGN KEY(project_id) REFERENCES projects (id) ON DELETE CASCADE, 
	FOREIGN KEY(element_id) REFERENCES elements (id) ON DELETE SET NULL, 
	FOREIGN KEY(uploaded_by) REFERENCES users (id) ON DELETE SET NULL
);
CREATE INDEX ix_photos_element_id ON photos (element_id);
CREATE INDEX ix_photos_project_id ON photos (project_id);

CREATE TABLE defects (
	id VARCHAR(36) NOT NULL, 
	project_id VARCHAR(64) NOT NULL, 
	photo_id VARCHAR(36) NOT NULL, 
	title VARCHAR(200) NOT NULL, 
	defect_type VARCHAR(64) NOT NULL, 
	severity VARCHAR(24) NOT NULL, 
	bbox_x_pct FLOAT NOT NULL, 
	bbox_y_pct FLOAT NOT NULL, 
	bbox_w_pct FLOAT NOT NULL, 
	bbox_h_pct FLOAT NOT NULL, 
	metric_label VARCHAR(80) NOT NULL, 
	source VARCHAR(32) NOT NULL, 
	resolution_status VARCHAR(24) DEFAULT 'open' NOT NULL, 
	confidence FLOAT DEFAULT '0.5' NOT NULL, 
	review_status VARCHAR(24) DEFAULT 'unreviewed' NOT NULL, 
	notes TEXT NOT NULL, 
	created_by VARCHAR(36), 
	created_at DATETIME NOT NULL, 
	PRIMARY KEY (id), 
	FOREIGN KEY(project_id) REFERENCES projects (id) ON DELETE CASCADE, 
	FOREIGN KEY(photo_id) REFERENCES photos (id) ON DELETE CASCADE, 
	FOREIGN KEY(created_by) REFERENCES users (id) ON DELETE SET NULL
);
CREATE INDEX ix_defects_photo_id ON defects (photo_id);
CREATE INDEX ix_defects_project_id ON defects (project_id);
CREATE INDEX ix_defects_resolution_status ON defects (resolution_status);
CREATE INDEX ix_defects_review_status ON defects (review_status);
CREATE INDEX ix_defects_severity ON defects (severity);

CREATE TABLE reviews (
	id VARCHAR(36) NOT NULL, 
	project_id VARCHAR(64) NOT NULL, 
	element_id VARCHAR(64) NOT NULL, 
	deviation_id VARCHAR(36), 
	reviewer_id VARCHAR(36), 
	status VARCHAR(24) NOT NULL, 
	comment TEXT NOT NULL, 
	created_at DATETIME NOT NULL, 
	updated_at DATETIME NOT NULL, 
	PRIMARY KEY (id), 
	FOREIGN KEY(project_id) REFERENCES projects (id) ON DELETE CASCADE, 
	FOREIGN KEY(element_id) REFERENCES elements (id) ON DELETE CASCADE, 
	FOREIGN KEY(deviation_id) REFERENCES deviations (id) ON DELETE SET NULL, 
	FOREIGN KEY(reviewer_id) REFERENCES users (id) ON DELETE SET NULL
);
CREATE INDEX ix_reviews_deviation_id ON reviews (deviation_id);
CREATE INDEX ix_reviews_element_id ON reviews (element_id);
CREATE INDEX ix_reviews_project_element ON reviews (project_id, element_id);
CREATE INDEX ix_reviews_project_id ON reviews (project_id);
CREATE INDEX ix_reviews_status ON reviews (status);

-- === PostgreSQL DDL Reference ===
-- CREATE TABLE users (
-- 	id VARCHAR(36) NOT NULL, 
-- 	email VARCHAR(255) NOT NULL, 
-- 	full_name VARCHAR(120) NOT NULL, 
-- 	role VARCHAR(24) NOT NULL, 
-- 	hashed_password VARCHAR(255) NOT NULL, 
-- 	is_active BOOLEAN NOT NULL, 
-- 	email_verified BOOLEAN DEFAULT '0' NOT NULL, 
-- 	failed_login_attempts INTEGER DEFAULT '0' NOT NULL, 
-- 	locked_until TIMESTAMP WITH TIME ZONE, 
-- 	token_valid_after TIMESTAMP WITH TIME ZONE, 
-- 	daily_ai_date VARCHAR(16), 
-- 	daily_ai_count INTEGER DEFAULT '0' NOT NULL, 
-- 	external_ai_consent BOOLEAN DEFAULT '0' NOT NULL, 
-- 	otp_code_hash VARCHAR(128), 
-- 	otp_expires_at TIMESTAMP WITH TIME ZONE, 
-- 	otp_purpose VARCHAR(24), 
-- 	created_at TIMESTAMP WITH TIME ZONE NOT NULL, 
-- 	PRIMARY KEY (id)
-- );
-- CREATE UNIQUE INDEX ix_users_email ON users (email);
-- CREATE INDEX ix_users_role ON users (role);
--
-- CREATE TABLE projects (
-- 	id VARCHAR(64) NOT NULL, 
-- 	name VARCHAR(200) NOT NULL, 
-- 	category VARCHAR(120) NOT NULL, 
-- 	type_tag VARCHAR(64) NOT NULL, 
-- 	location VARCHAR(200) NOT NULL, 
-- 	client VARCHAR(200) NOT NULL, 
-- 	footprint_shape VARCHAR(32) NOT NULL, 
-- 	foundation_type VARCHAR(32) NOT NULL, 
-- 	structural_system VARCHAR(32) NOT NULL, 
-- 	plot_width FLOAT NOT NULL, 
-- 	plot_depth FLOAT NOT NULL, 
-- 	show_crane BOOLEAN NOT NULL, 
-- 	is_demo BOOLEAN NOT NULL, 
-- 	is_sample BOOLEAN DEFAULT '0' NOT NULL, 
-- 	reconstruction_confidence FLOAT, 
-- 	accuracy_note TEXT, 
-- 	photo_path VARCHAR(512), 
-- 	health_score FLOAT NOT NULL, 
-- 	progress_4d FLOAT NOT NULL, 
-- 	rms_error_mm FLOAT, 
-- 	telemetry_json JSON NOT NULL, 
-- 	trend_4d_json JSON NOT NULL, 
-- 	created_by VARCHAR(36), 
-- 	created_at TIMESTAMP WITH TIME ZONE NOT NULL, 
-- 	updated_at TIMESTAMP WITH TIME ZONE NOT NULL, 
-- 	PRIMARY KEY (id), 
-- 	FOREIGN KEY(created_by) REFERENCES users (id) ON DELETE SET NULL
-- );
-- CREATE INDEX ix_projects_is_demo ON projects (is_demo);
-- CREATE INDEX ix_projects_is_sample ON projects (is_sample);
-- CREATE INDEX ix_projects_name ON projects (name);
-- CREATE INDEX ix_projects_type_tag ON projects (type_tag);
--
-- CREATE TABLE revoked_tokens (
-- 	jti VARCHAR(64) NOT NULL, 
-- 	user_id VARCHAR(36), 
-- 	expires_at TIMESTAMP WITH TIME ZONE NOT NULL, 
-- 	revoked_at TIMESTAMP WITH TIME ZONE NOT NULL, 
-- 	PRIMARY KEY (jti), 
-- 	FOREIGN KEY(user_id) REFERENCES users (id) ON DELETE CASCADE
-- );
-- CREATE INDEX ix_revoked_tokens_expires_at ON revoked_tokens (expires_at);
-- CREATE INDEX ix_revoked_tokens_user_id ON revoked_tokens (user_id);
--
-- CREATE TABLE audit_log (
-- 	id VARCHAR(36) NOT NULL, 
-- 	project_id VARCHAR(64), 
-- 	user_id VARCHAR(36), 
-- 	action VARCHAR(64) NOT NULL, 
-- 	entity_type VARCHAR(64) NOT NULL, 
-- 	entity_id VARCHAR(64), 
-- 	details_json JSON NOT NULL, 
-- 	created_at TIMESTAMP WITH TIME ZONE NOT NULL, 
-- 	PRIMARY KEY (id), 
-- 	FOREIGN KEY(project_id) REFERENCES projects (id) ON DELETE CASCADE, 
-- 	FOREIGN KEY(user_id) REFERENCES users (id) ON DELETE SET NULL
-- );
-- CREATE INDEX ix_audit_log_action ON audit_log (action);
-- CREATE INDEX ix_audit_log_project_id ON audit_log (project_id);
-- CREATE INDEX ix_audit_log_user_id ON audit_log (user_id);
-- CREATE INDEX ix_audit_project_created ON audit_log (project_id, created_at);
--
-- CREATE TABLE background_jobs (
-- 	id VARCHAR(36) NOT NULL, 
-- 	project_id VARCHAR(64), 
-- 	user_id VARCHAR(36), 
-- 	job_type VARCHAR(48) NOT NULL, 
-- 	status VARCHAR(24) NOT NULL, 
-- 	progress_pct INTEGER DEFAULT '0' NOT NULL, 
-- 	message VARCHAR(240) NOT NULL, 
-- 	result_json JSON NOT NULL, 
-- 	error_message TEXT, 
-- 	attempts INTEGER DEFAULT '0' NOT NULL, 
-- 	created_at TIMESTAMP WITH TIME ZONE NOT NULL, 
-- 	updated_at TIMESTAMP WITH TIME ZONE NOT NULL, 
-- 	PRIMARY KEY (id), 
-- 	FOREIGN KEY(project_id) REFERENCES projects (id) ON DELETE CASCADE, 
-- 	FOREIGN KEY(user_id) REFERENCES users (id) ON DELETE SET NULL
-- );
-- CREATE INDEX ix_background_jobs_job_type ON background_jobs (job_type);
-- CREATE INDEX ix_background_jobs_project_id ON background_jobs (project_id);
-- CREATE INDEX ix_background_jobs_status ON background_jobs (status);
-- CREATE INDEX ix_background_jobs_user_id ON background_jobs (user_id);
--
-- CREATE TABLE bim_models (
-- 	id VARCHAR(36) NOT NULL, 
-- 	project_id VARCHAR(64) NOT NULL, 
-- 	name VARCHAR(200) NOT NULL, 
-- 	file_path VARCHAR(512) NOT NULL, 
-- 	file_format VARCHAR(16) NOT NULL, 
-- 	file_size_bytes INTEGER NOT NULL, 
-- 	schema_version VARCHAR(32), 
-- 	element_count INTEGER NOT NULL, 
-- 	level_count INTEGER NOT NULL, 
-- 	parse_status VARCHAR(32) NOT NULL, 
-- 	parse_error TEXT, 
-- 	created_by VARCHAR(36), 
-- 	created_at TIMESTAMP WITH TIME ZONE NOT NULL, 
-- 	PRIMARY KEY (id), 
-- 	FOREIGN KEY(project_id) REFERENCES projects (id) ON DELETE CASCADE, 
-- 	FOREIGN KEY(created_by) REFERENCES users (id) ON DELETE SET NULL
-- );
-- CREATE INDEX ix_bim_models_parse_status ON bim_models (parse_status);
-- CREATE INDEX ix_bim_models_project_id ON bim_models (project_id);
--
-- CREATE TABLE project_members (
-- 	id VARCHAR(36) NOT NULL, 
-- 	project_id VARCHAR(64) NOT NULL, 
-- 	user_id VARCHAR(36) NOT NULL, 
-- 	role VARCHAR(24) DEFAULT 'viewer' NOT NULL, 
-- 	invited_by VARCHAR(36), 
-- 	created_at TIMESTAMP WITH TIME ZONE NOT NULL, 
-- 	PRIMARY KEY (id), 
-- 	FOREIGN KEY(project_id) REFERENCES projects (id) ON DELETE CASCADE, 
-- 	FOREIGN KEY(user_id) REFERENCES users (id) ON DELETE CASCADE, 
-- 	FOREIGN KEY(invited_by) REFERENCES users (id) ON DELETE SET NULL
-- );
-- CREATE UNIQUE INDEX ix_project_members_proj_user ON project_members (project_id, user_id);
-- CREATE INDEX ix_project_members_project_id ON project_members (project_id);
-- CREATE INDEX ix_project_members_user_id ON project_members (user_id);
--
-- CREATE TABLE reports (
-- 	id VARCHAR(36) NOT NULL, 
-- 	project_id VARCHAR(64) NOT NULL, 
-- 	title VARCHAR(200) NOT NULL, 
-- 	file_path VARCHAR(512) NOT NULL, 
-- 	reviewer_name VARCHAR(120) NOT NULL, 
-- 	is_demo BOOLEAN NOT NULL, 
-- 	summary_json JSON NOT NULL, 
-- 	created_by VARCHAR(36), 
-- 	created_at TIMESTAMP WITH TIME ZONE NOT NULL, 
-- 	PRIMARY KEY (id), 
-- 	FOREIGN KEY(project_id) REFERENCES projects (id) ON DELETE CASCADE, 
-- 	FOREIGN KEY(created_by) REFERENCES users (id) ON DELETE SET NULL
-- );
-- CREATE INDEX ix_reports_project_id ON reports (project_id);
--
-- CREATE TABLE scans (
-- 	id VARCHAR(36) NOT NULL, 
-- 	project_id VARCHAR(64) NOT NULL, 
-- 	name VARCHAR(200) NOT NULL, 
-- 	file_path VARCHAR(512) NOT NULL, 
-- 	file_format VARCHAR(16) NOT NULL, 
-- 	file_size_bytes INTEGER NOT NULL, 
-- 	point_count INTEGER NOT NULL, 
-- 	octree_dir VARCHAR(512), 
-- 	bounds_json JSON NOT NULL, 
-- 	noise_sigma_mm FLOAT, 
-- 	upload_status VARCHAR(32) NOT NULL, 
-- 	created_by VARCHAR(36), 
-- 	created_at TIMESTAMP WITH TIME ZONE NOT NULL, 
-- 	PRIMARY KEY (id), 
-- 	FOREIGN KEY(project_id) REFERENCES projects (id) ON DELETE CASCADE, 
-- 	FOREIGN KEY(created_by) REFERENCES users (id) ON DELETE SET NULL
-- );
-- CREATE INDEX ix_scans_project_id ON scans (project_id);
-- CREATE INDEX ix_scans_upload_status ON scans (upload_status);
--
-- CREATE TABLE settings (
-- 	id VARCHAR(36) NOT NULL, 
-- 	project_id VARCHAR(64), 
-- 	match_threshold_mm FLOAT NOT NULL, 
-- 	minor_threshold_mm FLOAT NOT NULL, 
-- 	min_coverage_ratio FLOAT NOT NULL, 
-- 	max_noise_mm FLOAT NOT NULL, 
-- 	units VARCHAR(16) NOT NULL, 
-- 	updated_by VARCHAR(36), 
-- 	updated_at TIMESTAMP WITH TIME ZONE NOT NULL, 
-- 	PRIMARY KEY (id), 
-- 	FOREIGN KEY(project_id) REFERENCES projects (id) ON DELETE CASCADE, 
-- 	FOREIGN KEY(updated_by) REFERENCES users (id) ON DELETE SET NULL
-- );
-- CREATE UNIQUE INDEX ix_settings_project_id ON settings (project_id);
--
-- CREATE TABLE alignment_runs (
-- 	id VARCHAR(36) NOT NULL, 
-- 	project_id VARCHAR(64) NOT NULL, 
-- 	bim_model_id VARCHAR(36), 
-- 	scan_id VARCHAR(36) NOT NULL, 
-- 	method VARCHAR(48) NOT NULL, 
-- 	status VARCHAR(24) NOT NULL, 
-- 	progress_pct INTEGER NOT NULL, 
-- 	fitness FLOAT, 
-- 	inlier_rmse_m FLOAT, 
-- 	transform_matrix_json JSON NOT NULL, 
-- 	manual_points_json JSON, 
-- 	duration_ms INTEGER, 
-- 	error_message TEXT, 
-- 	created_by VARCHAR(36), 
-- 	created_at TIMESTAMP WITH TIME ZONE NOT NULL, 
-- 	PRIMARY KEY (id), 
-- 	FOREIGN KEY(project_id) REFERENCES projects (id) ON DELETE CASCADE, 
-- 	FOREIGN KEY(bim_model_id) REFERENCES bim_models (id) ON DELETE SET NULL, 
-- 	FOREIGN KEY(scan_id) REFERENCES scans (id) ON DELETE CASCADE, 
-- 	FOREIGN KEY(created_by) REFERENCES users (id) ON DELETE SET NULL
-- );
-- CREATE INDEX ix_alignment_runs_bim_model_id ON alignment_runs (bim_model_id);
-- CREATE INDEX ix_alignment_runs_project_id ON alignment_runs (project_id);
-- CREATE INDEX ix_alignment_runs_scan_id ON alignment_runs (scan_id);
-- CREATE INDEX ix_alignment_runs_status ON alignment_runs (status);
--
-- CREATE TABLE build_designs (
-- 	id VARCHAR(36) NOT NULL, 
-- 	project_id VARCHAR(64) NOT NULL, 
-- 	name VARCHAR(200) NOT NULL, 
-- 	footprint_shape VARCHAR(32) NOT NULL, 
-- 	foundation_type VARCHAR(32) NOT NULL, 
-- 	structural_system VARCHAR(32) NOT NULL, 
-- 	plot_width FLOAT NOT NULL, 
-- 	plot_depth FLOAT NOT NULL, 
-- 	floors_json JSON NOT NULL, 
-- 	rough_concrete_m3 FLOAT NOT NULL, 
-- 	rough_steel_tons FLOAT NOT NULL, 
-- 	gross_floor_area_m2 FLOAT NOT NULL, 
-- 	promoted_bim_model_id VARCHAR(36), 
-- 	created_by VARCHAR(36), 
-- 	created_at TIMESTAMP WITH TIME ZONE NOT NULL, 
-- 	updated_at TIMESTAMP WITH TIME ZONE NOT NULL, 
-- 	PRIMARY KEY (id), 
-- 	FOREIGN KEY(project_id) REFERENCES projects (id) ON DELETE CASCADE, 
-- 	FOREIGN KEY(promoted_bim_model_id) REFERENCES bim_models (id) ON DELETE SET NULL, 
-- 	FOREIGN KEY(created_by) REFERENCES users (id) ON DELETE SET NULL
-- );
-- CREATE INDEX ix_build_designs_project_id ON build_designs (project_id);
--
-- CREATE TABLE levels (
-- 	id VARCHAR(64) NOT NULL, 
-- 	project_id VARCHAR(64) NOT NULL, 
-- 	bim_model_id VARCHAR(36), 
-- 	ifc_global_id VARCHAR(64), 
-- 	floor_number INTEGER NOT NULL, 
-- 	name VARCHAR(120) NOT NULL, 
-- 	elevation_m FLOAT NOT NULL, 
-- 	height_m FLOAT NOT NULL, 
-- 	scale FLOAT NOT NULL, 
-- 	stage VARCHAR(32) NOT NULL, 
-- 	created_at TIMESTAMP WITH TIME ZONE NOT NULL, 
-- 	PRIMARY KEY (id), 
-- 	FOREIGN KEY(project_id) REFERENCES projects (id) ON DELETE CASCADE, 
-- 	FOREIGN KEY(bim_model_id) REFERENCES bim_models (id) ON DELETE CASCADE
-- );
-- CREATE INDEX ix_levels_bim_model_id ON levels (bim_model_id);
-- CREATE INDEX ix_levels_ifc_global_id ON levels (ifc_global_id);
-- CREATE INDEX ix_levels_project_id ON levels (project_id);
--
-- CREATE TABLE elements (
-- 	id VARCHAR(64) NOT NULL, 
-- 	project_id VARCHAR(64) NOT NULL, 
-- 	bim_model_id VARCHAR(36), 
-- 	level_id VARCHAR(64), 
-- 	ifc_global_id VARCHAR(64), 
-- 	ifc_type VARCHAR(64) NOT NULL, 
-- 	category VARCHAR(64) NOT NULL, 
-- 	name VARCHAR(200) NOT NULL, 
-- 	planned_x FLOAT NOT NULL, 
-- 	planned_y FLOAT NOT NULL, 
-- 	planned_z FLOAT NOT NULL, 
-- 	dim_x FLOAT NOT NULL, 
-- 	dim_y FLOAT NOT NULL, 
-- 	dim_z FLOAT NOT NULL, 
-- 	bbox_json JSON NOT NULL, 
-- 	properties_json JSON NOT NULL, 
-- 	mesh_ref VARCHAR(255), 
-- 	created_at TIMESTAMP WITH TIME ZONE NOT NULL, 
-- 	PRIMARY KEY (id), 
-- 	FOREIGN KEY(project_id) REFERENCES projects (id) ON DELETE CASCADE, 
-- 	FOREIGN KEY(bim_model_id) REFERENCES bim_models (id) ON DELETE CASCADE, 
-- 	FOREIGN KEY(level_id) REFERENCES levels (id) ON DELETE SET NULL
-- );
-- CREATE INDEX ix_elements_bim_model_id ON elements (bim_model_id);
-- CREATE INDEX ix_elements_ifc_global_id ON elements (ifc_global_id);
-- CREATE INDEX ix_elements_level_id ON elements (level_id);
-- CREATE INDEX ix_elements_project_category ON elements (project_id, category);
-- CREATE INDEX ix_elements_project_id ON elements (project_id);
-- CREATE INDEX ix_elements_project_level ON elements (project_id, level_id);
--
-- CREATE TABLE deviations (
-- 	id VARCHAR(36) NOT NULL, 
-- 	project_id VARCHAR(64) NOT NULL, 
-- 	element_id VARCHAR(64) NOT NULL, 
-- 	scan_id VARCHAR(36) NOT NULL, 
-- 	alignment_run_id VARCHAR(36) NOT NULL, 
-- 	signed_offset_mm FLOAT, 
-- 	abs_offset_mm FLOAT, 
-- 	scanned_x FLOAT, 
-- 	scanned_y FLOAT, 
-- 	scanned_z FLOAT, 
-- 	scan_noise_mm FLOAT, 
-- 	coverage_ratio FLOAT NOT NULL, 
-- 	point_count_near INTEGER NOT NULL, 
-- 	status VARCHAR(24) NOT NULL, 
-- 	computed_at TIMESTAMP WITH TIME ZONE NOT NULL, 
-- 	PRIMARY KEY (id), 
-- 	FOREIGN KEY(project_id) REFERENCES projects (id) ON DELETE CASCADE, 
-- 	FOREIGN KEY(element_id) REFERENCES elements (id) ON DELETE CASCADE, 
-- 	FOREIGN KEY(scan_id) REFERENCES scans (id) ON DELETE CASCADE, 
-- 	FOREIGN KEY(alignment_run_id) REFERENCES alignment_runs (id) ON DELETE CASCADE
-- );
-- CREATE INDEX ix_deviations_alignment_run_id ON deviations (alignment_run_id);
-- CREATE INDEX ix_deviations_elem_scan_run ON deviations (element_id, scan_id, alignment_run_id);
-- CREATE INDEX ix_deviations_element_id ON deviations (element_id);
-- CREATE INDEX ix_deviations_project_id ON deviations (project_id);
-- CREATE INDEX ix_deviations_run_status ON deviations (alignment_run_id, status);
-- CREATE INDEX ix_deviations_scan_id ON deviations (scan_id);
-- CREATE INDEX ix_deviations_status ON deviations (status);
--
-- CREATE TABLE photos (
-- 	id VARCHAR(36) NOT NULL, 
-- 	project_id VARCHAR(64) NOT NULL, 
-- 	element_id VARCHAR(64), 
-- 	title VARCHAR(200) NOT NULL, 
-- 	location_label VARCHAR(200) NOT NULL, 
-- 	file_path VARCHAR(512) NOT NULL, 
-- 	width_px INTEGER NOT NULL, 
-- 	height_px INTEGER NOT NULL, 
-- 	uploaded_by VARCHAR(36), 
-- 	created_at TIMESTAMP WITH TIME ZONE NOT NULL, 
-- 	PRIMARY KEY (id), 
-- 	FOREIGN KEY(project_id) REFERENCES projects (id) ON DELETE CASCADE, 
-- 	FOREIGN KEY(element_id) REFERENCES elements (id) ON DELETE SET NULL, 
-- 	FOREIGN KEY(uploaded_by) REFERENCES users (id) ON DELETE SET NULL
-- );
-- CREATE INDEX ix_photos_element_id ON photos (element_id);
-- CREATE INDEX ix_photos_project_id ON photos (project_id);
--
-- CREATE TABLE defects (
-- 	id VARCHAR(36) NOT NULL, 
-- 	project_id VARCHAR(64) NOT NULL, 
-- 	photo_id VARCHAR(36) NOT NULL, 
-- 	title VARCHAR(200) NOT NULL, 
-- 	defect_type VARCHAR(64) NOT NULL, 
-- 	severity VARCHAR(24) NOT NULL, 
-- 	bbox_x_pct FLOAT NOT NULL, 
-- 	bbox_y_pct FLOAT NOT NULL, 
-- 	bbox_w_pct FLOAT NOT NULL, 
-- 	bbox_h_pct FLOAT NOT NULL, 
-- 	metric_label VARCHAR(80) NOT NULL, 
-- 	source VARCHAR(32) NOT NULL, 
-- 	resolution_status VARCHAR(24) DEFAULT 'open' NOT NULL, 
-- 	confidence FLOAT DEFAULT '0.5' NOT NULL, 
-- 	review_status VARCHAR(24) DEFAULT 'unreviewed' NOT NULL, 
-- 	notes TEXT NOT NULL, 
-- 	created_by VARCHAR(36), 
-- 	created_at TIMESTAMP WITH TIME ZONE NOT NULL, 
-- 	PRIMARY KEY (id), 
-- 	FOREIGN KEY(project_id) REFERENCES projects (id) ON DELETE CASCADE, 
-- 	FOREIGN KEY(photo_id) REFERENCES photos (id) ON DELETE CASCADE, 
-- 	FOREIGN KEY(created_by) REFERENCES users (id) ON DELETE SET NULL
-- );
-- CREATE INDEX ix_defects_photo_id ON defects (photo_id);
-- CREATE INDEX ix_defects_project_id ON defects (project_id);
-- CREATE INDEX ix_defects_resolution_status ON defects (resolution_status);
-- CREATE INDEX ix_defects_review_status ON defects (review_status);
-- CREATE INDEX ix_defects_severity ON defects (severity);
--
-- CREATE TABLE reviews (
-- 	id VARCHAR(36) NOT NULL, 
-- 	project_id VARCHAR(64) NOT NULL, 
-- 	element_id VARCHAR(64) NOT NULL, 
-- 	deviation_id VARCHAR(36), 
-- 	reviewer_id VARCHAR(36), 
-- 	status VARCHAR(24) NOT NULL, 
-- 	comment TEXT NOT NULL, 
-- 	created_at TIMESTAMP WITH TIME ZONE NOT NULL, 
-- 	updated_at TIMESTAMP WITH TIME ZONE NOT NULL, 
-- 	PRIMARY KEY (id), 
-- 	FOREIGN KEY(project_id) REFERENCES projects (id) ON DELETE CASCADE, 
-- 	FOREIGN KEY(element_id) REFERENCES elements (id) ON DELETE CASCADE, 
-- 	FOREIGN KEY(deviation_id) REFERENCES deviations (id) ON DELETE SET NULL, 
-- 	FOREIGN KEY(reviewer_id) REFERENCES users (id) ON DELETE SET NULL
-- );
-- CREATE INDEX ix_reviews_deviation_id ON reviews (deviation_id);
-- CREATE INDEX ix_reviews_element_id ON reviews (element_id);
-- CREATE INDEX ix_reviews_project_element ON reviews (project_id, element_id);
-- CREATE INDEX ix_reviews_project_id ON reviews (project_id);
-- CREATE INDEX ix_reviews_status ON reviews (status);
